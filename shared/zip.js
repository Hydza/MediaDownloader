// Shared by content scripts, the offscreen document and the gallery module.
globalThis.MediaDownloaderZip = (() => {
	const maxBytes = 640 * 1024 ** 2;
	function checkSize(bytes) {
		if (bytes > maxBytes) {
			throw Object.assign(new RangeError('ZIP exceeds 640 MiB'), { code: 'ZIP_TOO_LARGE' });
		}
	}
	/** @type {Uint32Array | undefined} */
	let crcTable;

	async function crc32(/** @type {Blob} */ file) {
		if (!crcTable) {
			crcTable = new Uint32Array(256);
			for (let n = 0; n < 256; n++) {
				let c = n;
				for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
				crcTable[n] = c >>> 0;
			}
		}
		let crc = 0xffffffff;
		// Bound the temporary buffer even when a ZIP contains large videos.
		const chunkSize = 1024 * 1024;
		for (let start = 0; start < file.size; start += chunkSize) {
			const bytes = new Uint8Array(await file.slice(start, start + chunkSize).arrayBuffer());
			for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
		}
		return (crc ^ 0xffffffff) >>> 0;
	}

	function dosDateTime(/** @type {Date} */ date) {
		const year = Math.max(date.getFullYear(), 1980);
		return {
			time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
			date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
		};
	}

	/** @returns {Promise<Blob>} */
	async function createZip(/** @type {{ title: string, data: Blob, date?: Date }[]} */ files) {
		if (files.length > 0xffff) throw new Error('Too many files for a ZIP archive.');
		const encoder = new TextEncoder();
		// Stored entries have two UTF-8 names, two headers and one common end record.
		let archiveBytes = 22;
		const names = files.map(file => {
			const name = encoder.encode(file.title);
			if (name.length > 0xffff) throw new RangeError('ZIP filename too long');
			archiveBytes += 30 + 46 + 2 * name.length + file.data.size;
			checkSize(archiveBytes);
			return name;
		});
		/** @type {BlobPart[]} */
		const parts = [];
		/** @type {Uint8Array[]} */
		const central = [];
		let offset = 0;

		for (const [index, file] of files.entries()) {
			const name = names[index];
			const crc = await crc32(file.data);
			const { time, date } = dosDateTime(file.date ?? new Date());
			const size = file.data.size;

			const local = new DataView(new ArrayBuffer(30));
			local.setUint32(0, 0x04034b50, true);
			local.setUint16(4, 20, true); // version needed
			local.setUint16(6, 0x0800, true); // UTF-8 names
			local.setUint16(8, 0, true); // stored
			local.setUint16(10, time, true);
			local.setUint16(12, date, true);
			local.setUint32(14, crc, true);
			local.setUint32(18, size, true);
			local.setUint32(22, size, true);
			local.setUint16(26, name.length, true);
			parts.push(local.buffer, name, file.data);

			const entry = new DataView(new ArrayBuffer(46));
			entry.setUint32(0, 0x02014b50, true);
			entry.setUint16(4, 20, true); // version made by
			entry.setUint16(6, 20, true);
			entry.setUint16(8, 0x0800, true);
			entry.setUint16(10, 0, true);
			entry.setUint16(12, time, true);
			entry.setUint16(14, date, true);
			entry.setUint32(16, crc, true);
			entry.setUint32(20, size, true);
			entry.setUint32(24, size, true);
			entry.setUint16(28, name.length, true);
			entry.setUint32(42, offset, true);
			const record = new Uint8Array(46 + name.length);
			record.set(new Uint8Array(entry.buffer));
			record.set(name, 46);
			central.push(record);

			offset += 30 + name.length + size;
		}

		const centralSize = central.reduce((total, record) => total + record.length, 0);
		const end = new DataView(new ArrayBuffer(22));
		end.setUint32(0, 0x06054b50, true);
		end.setUint16(8, files.length, true);
		end.setUint16(10, files.length, true);
		end.setUint32(12, centralSize, true);
		end.setUint32(16, offset, true);

		const archive = new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
		globalThis.mdTrace?.('archive.created', { count: files.length, bytes: archive.size });
		return archive;
	}

	function uniqueName(name, taken, style = 'parentheses') {
		const dot = name.lastIndexOf('.');
		const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
		let candidate = name;
		for (let i = 2; taken.has(candidate.toLowerCase()); i++) {
			const suffix = style === 'underscore' ? `_${i}` : ` (${i})`;
			candidate = stem + suffix + extension;
		}
		taken.add(candidate.toLowerCase());
		return candidate;
	}

	return Object.freeze({ createZip, uniqueName, maxBytes, checkSize });
})();
