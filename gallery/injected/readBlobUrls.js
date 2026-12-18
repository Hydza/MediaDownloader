// @ts-check
// Runs in the frame that owns the blob URLs. Keep the original URL on failure.
export async function readBlobUrls(/** @type {string[]} */ urls) {
	const results = [...urls];
	const signal = AbortSignal.timeout(8000);
	let next = 0;
	async function readNext() {
		while (next < urls.length && !signal.aborted) {
			const index = next++;
			try {
				const response = await fetch(urls[index], { signal });
				if (!response.ok) continue;
				const blob = await response.blob();
				if (!blob.type.startsWith('image/')) continue;
				const reader = new FileReader();
				await new Promise(resolve => {
					reader.onloadend = resolve;
					reader.readAsDataURL(blob);
				});
				if (typeof reader.result === 'string') results[index] = reader.result;
			} catch {
				// A page may revoke a blob when a carousel moves on.
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(4, urls.length) }, readNext));
	return results;
}
