// The worker reports failures in English. Both Facebook interfaces translate them here
// and fall back to their own generic text when a message is not listed.
globalThis.mediaDownloaderFacebookError ??= (() => {
  const messages = new Map([
    ['Could not prepare the ZIP.', 'No se pudo preparar el ZIP.'],
    ['Could not merge audio and video.', 'No se pudieron unir el audio y el video.'],
    ['Both tracks must use an MP4 container to merge them.', 'Las dos pistas deben ser MP4 para poder unirlas.'],
    ['The merge timed out.', 'La unión de pistas tardó demasiado.'],
    ['The download stopped making progress.', 'La descarga dejó de avanzar.'],
    ['Too many downloads are pending.', 'Hay demasiadas descargas pendientes.'],
    ['The source tab was closed.', 'Se cerró la pestaña de origen.'],
    ['The download stopped before it reached the browser. Try again.', 'La descarga se detuvo antes de llegar al navegador. Inténtalo de nuevo.'],
    ['Activate detection in MediaDownloader before continuing.', 'Activa la detección en MediaDownloader para continuar.'],
    ['Invalid request.', 'Petición no válida.'],
    ['Invalid settings.', 'Ajustes no válidos.'],
    ['Enable the Facebook controls.', 'Activa los controles en Facebook.'],
    ['Select at least one file.', 'Elige al menos un archivo.'],
    ['The post changed. Refresh the list.', 'Cambió la publicación. Actualiza la lista.'],
    ['Invalid selection.', 'Selección no válida.'],
    ['Invalid link.', 'Enlace no válido.'],
    ['Empty file. Refresh the post.', 'Archivo vacío. Actualiza la publicación.'],
    ['Too many files for a ZIP archive.', 'Demasiados archivos para un ZIP.'],
    ['The ZIP size limit was exceeded.', 'Se excedió el tamaño máximo del ZIP.'],
    ['The ZIP directory is too large.', 'Directorio ZIP demasiado grande.'],
    ['Download interrupted: USER_CANCELED', 'Se canceló la descarga.'],
    ['Download interrupted: FILE_NO_SPACE', 'No hay espacio suficiente en el disco.'],
    ['Download interrupted: FILE_ACCESS_DENIED', 'No se pudo escribir en la carpeta de descargas.'],
  ]);
  const patterns = [
    [/URL may have expired/, 'El enlace caducó. Recarga la página de Facebook.'],
    [/-byte safety limit/, 'El archivo supera el tamaño máximo permitido.'],
    [/no offscreen API/, 'Este navegador no puede unir audio y video.'],
    [/^Download interrupted: (?:NETWORK|SERVER)_/, 'Se interrumpió la conexión durante la descarga.'],
  ];
  return message => messages.get(message) || patterns.find(([pattern]) => pattern.test(message))?.[1];
})();
