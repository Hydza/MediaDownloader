<div align="center">

[English](README.md) · **Español**

<img src="assets/brand/icon_128.png" width="88" alt="MediaDownloader">

# MediaDownloader

Guarda carruseles de Instagram, vídeos de Facebook e imágenes de la web desde un solo panel.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-4F46E5?style=flat-square)
![Versión 1.0.1](https://img.shields.io/badge/Version-1.0.1-2563EB?style=flat-square)
![Chrome · Brave · Edge](https://img.shields.io/badge/Chrome%20%C2%B7%20Brave%20%C2%B7%20Edge-334155?style=flat-square)
[![Licencia MIT](https://img.shields.io/badge/License-MIT-0F766E?style=flat-square)](LICENSE)
[![100% Local · No Telemetry](https://img.shields.io/badge/100%25%20Local%20%C2%B7%20No%20Telemetry-16724B?style=flat-square)](docs/PRIVACY.html)

<img src="docs/screenshots/hero-panel.png" width="420" alt="Panel lateral de MediaDownloader con cinco de las seis fotos del carrusel seleccionadas y botones para descargarlas o guardar un ZIP">

[**Descargar v1.0.1**](https://github.com/Hydza/MediaDownloader/releases/download/v1.0.1/MediaDownloader-v1.0.1.zip) · [Instalación](#instalación) · [Inicio rápido](#inicio-rápido)

</div>

**Contenido** · [Funciones](#funciones) · [Capturas](#capturas) · [Instalación](#instalación) · [Inicio rápido](#inicio-rápido) · [Atajos](#atajos) · [Permisos y privacidad](#permisos-y-privacidad) · [Archivos del proyecto](#archivos-del-proyecto) · [Licencia](#licencia)

## Funciones

### Instagram

- Explora publicaciones, reels, historias y destacadas. Elige elementos del carrusel o guarda la selección en un ZIP. Si aparece **En página**, avanza por el carrusel para cargar más fotos o vídeos.
- Elige botones integrados o flotantes, personaliza los nombres de archivo y selecciona **Máxima (DASH)** o **Compatible (H.264)**. Puedes activar H.264 como alternativa si falla DASH.
- Abre un adjunto en Mensajes para guardar una foto, un vídeo o una nota de voz disponible. Si aparece **Guardar reproducción**, mantén abierto el visor para crear un WebM en tiempo real con las pistas del reproductor activo. La extensión no graba la pantalla ni el micrófono.
- Cada pestaña puede reutilizar los metadatos de hasta ocho colecciones completas de 20 elementos como máximo. Los datos caducan a los 30 segundos en publicaciones y a los 10 en historias y destacadas. Los carruseles parciales y los adjuntos de Mensajes quedan fuera de esta caché.

### Facebook

- La detección comienza al pulsar **Aceptar y activar detección**. Usa **Ahora** para ver el contenido activo, **Biblioteca** para filtrar y seleccionar archivos y **Guardados** para consultar las descargas completadas en esa pestaña.
- Elige una de las calidades disponibles. La extensión puede unir pistas compatibles de vídeo y audio en un MP4 local. **Descarga directa** omite este paso y el vídeo puede quedar sin sonido.
- La biblioteca conserva por defecto hasta 500 registros por pestaña durante 24 horas. Las pestañas comparten 5 MiB para metadatos serializados en UTF-8, ajustables entre 1 y 8 MiB. También puedes organizar las capturas por página.
- Al vaciar la biblioteca se conserva **Guardados**. Al cerrar una pestaña se eliminan sus dos listas. Los archivos descargados permanecen en el disco.

### Galería

- Abre **Imágenes** para buscar en la página, los enlaces a imágenes, los fondos y los recursos cargados. **En vivo** añade imágenes al desplazarte y se pausa al ocultar la galería. Para guardar el contenido de un lienzo, activa **Capturar canvas** y vuelve a escanear manualmente.
- Filtra por dimensiones, orientación o URL con texto, comodines o expresiones regulares. Revisa las imágenes excluidas, oculta duplicados y define una subcarpeta o un patrón de nombres en **Opciones**.
- Descarga archivos sueltos o prepara un ZIP. La galería avisa a partir de 576 MiB. El límite de cada ZIP local es de **640 MiB**, incluidos los nombres y las cabeceras. Divide las selecciones grandes y mantén abierta la ventana hasta que termine la preparación.

### Panel lateral y diagnóstico

El icono de la barra de herramientas abre el panel de la pestaña activa. Puedes separarlo en una ventana flotante que sigue a la ventana original del navegador. El panel usa el idioma del navegador. Los controles de la página siguen el idioma del sitio cuando está en español o inglés.

Haz clic derecho en el icono de la extensión y abre **Opciones**. Pulsa **Iniciar registro**, reproduce el problema y elige **Detener y descargar JSON**. El registro conserva hasta 1024 eventos recientes y cuenta los reemplazados en `dropped`. Los eventos y contadores de Facebook se exportan por separado.

## Capturas

La extensión se muestra en inglés con contenido de demostración sintético. Pulsa una captura para ampliarla.

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/hero-panel.png" alt="Panel lateral con las pestañas Imágenes, Facebook e Instagram"><br><strong>Panel lateral</strong> · Selección de fotos del carrusel</td>
    <td width="50%" align="center"><img src="docs/screenshots/instagram-panel.png" alt="Visor de Instagram sobre la página con la primera de seis fotos y el botón de descarga"><br><strong>Instagram</strong> · Vista previa de la foto activa</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/facebook-library.png" alt="Cuatro vídeos de Facebook seleccionados con su duración y calidades de 720p y 1080p"><br><strong>Facebook</strong> · Descarga de varios vídeos</td>
    <td align="center"><img src="docs/screenshots/gallery-filters.png" alt="Galería con filtros de tamaño y orientación, ocho miniaturas seleccionadas y ZIP activado"><br><strong>Galería</strong> · Filtros y descarga en ZIP</td>
  </tr>
</table>

## Instalación

Usa Chrome, Brave o Edge de escritorio con Chromium 121 o posterior. La extensión incluye todas sus dependencias.

### Desde GitHub Releases

1. Abre la [versión v1.0.1](https://github.com/Hydza/MediaDownloader/releases/tag/v1.0.1) y descarga **MediaDownloader-v1.0.1.zip** desde **Assets**.
2. Extrae el ZIP en una carpeta permanente. Conserva esa carpeta mientras la extensión esté instalada.
3. Escribe `chrome://extensions`, `brave://extensions` o `edge://extensions` en la barra de direcciones.
4. Activa el **Modo de desarrollador**, pulsa **Cargar descomprimida** y selecciona la carpeta que contiene `manifest.json`.
5. Fija MediaDownloader en la barra de herramientas y recarga las pestañas de Instagram o Facebook que ya estuvieran abiertas.

### Desde el código fuente

```sh
git clone https://github.com/Hydza/MediaDownloader.git
```

Sigue los pasos 3 a 5 y selecciona la carpeta clonada `MediaDownloader`. No hace falta instalar paquetes ni compilar.

## Inicio rápido

1. Abre una página con contenido que tengas permiso para guardar y pulsa el icono de la extensión.
2. En **Instagram**, abre una publicación y pulsa **Detectar contenido**. En **Facebook**, activa la detección, reproduce un vídeo y abre **Biblioteca**. En otras páginas, elige **Imágenes**.
3. Selecciona los elementos y pulsa el botón de descarga. Si caduca un enlace, vuelve a abrir el contenido y repite la búsqueda. La disponibilidad depende del sitio y de tu sesión.

## Atajos

| Dónde | Teclas | Acción |
| --- | --- | --- |
| Pestaña activa de Facebook | `Alt+Shift+D` | Descarga el contenido en reproducción. Si el navegador no ha asignado el comando, revisa los atajos de las extensiones. |
| Biblioteca de Facebook | Flechas · `S` · `D` · `Q` | Mover el foco, marcar o desmarcar una tarjeta, descargar la tarjeta enfocada o guardar la selección. Puedes cambiar estos atajos. |
| Página de Instagram | `Mayús+D` · `Mayús+S` · `Mayús+A` · `Esc` | Accionar el botón de descarga, alternar el modo de selección en el visor abierto, marcar o desmarcar todo durante la selección, o cerrar el visor. |
| Galería | `Mayús+clic` · `Espacio` · `Intro` | Seleccionar un rango, marcar o desmarcar la imagen enfocada o ampliarla. |
| Galería | `Ctrl+A` · `Esc` · `Ctrl+Intro` | Seleccionar las imágenes visibles, desmarcar la selección o iniciar la descarga. |

## Permisos y privacidad

El procesamiento de archivos, la creación de ZIP y el diagnóstico se realizan en tu dispositivo. Las vistas previas y las descargas contactan con los sitios de origen y sus redes de distribución. Instagram usa tu sesión actual y guarda las preferencias en el almacenamiento local del sitio. MediaDownloader no recopila estadísticas de uso ni envía informes de diagnóstico automáticamente.

| Permiso o acceso a sitios | Finalidad |
| --- | --- |
| `sidePanel` | Abrir el panel lateral del navegador junto a la página activa. |
| `activeTab` | Acceder temporalmente a la página actual al pulsar el icono de la barra de herramientas. |
| `scripting` | Ejecutar el escaneo de imágenes y cargar los controles y utilidades de cada sitio en páginas autorizadas. |
| `webRequest` | Detectar solicitudes de medios de Facebook, incluidas las de MP4 y rangos de bytes a su red de distribución. |
| `webNavigation` | Seguir los cambios de página en Facebook e identificar el documento actual al reconectar los controles de Instagram. |
| `storage` | Guardar localmente preferencias, consentimiento y diagnósticos, y conservar capturas y registros de descarga durante la sesión. |
| `alarms` | Comprobar periódicamente si han caducado registros de Facebook. |
| `downloads` | Iniciar descargas, consultar su estado y localizar archivos guardados. |
| `offscreen` | Preparar archivos de Facebook y direcciones Blob en un documento oculto de la extensión. |
| `declarativeNetRequestWithHostAccess` | Establecer la referencia de Facebook en solicitudes compatibles a su red de distribución. La regla `fbcdn_referer` comienza desactivada y se activa tras el consentimiento. |
| `https://*.facebook.com/*` | Mostrar los controles de Facebook y detectar contenido tras el consentimiento. |
| `https://*.fbcdn.net/*` | Detectar solicitudes de medios de Facebook y obtener miniaturas y archivos. |
| `https://www.instagram.com/*` | Mostrar los controles de Instagram y consultar los datos del contenido disponible para tu sesión. |
| `https://*.cdninstagram.com/*` | Cargar vistas previas y archivos de Instagram. |
| `<all_urls>` (opcional) | Permitir que la galería explore otras pestañas y lea imágenes HTTP o HTTPS para crear ZIP. Se mantienen las restricciones del navegador. |

Consulta la [política de privacidad y los avisos de terceros](docs/PRIVACY.html) para conocer los plazos de conservación y las opciones de exportación local.

## Archivos del proyecto

<details>
<summary>Guía de carpetas y librerías de terceros</summary>

```text
manifest.json   Configuración y permisos de Manifest V3
background.js   Punto de entrada del service worker
_locales/       Textos del navegador en inglés y español
assets/         Iconos y fuente local Manrope
panel/          Panel lateral, ventana flotante y diagnóstico
instagram/      Controles en la página, selección y unión de pistas
facebook/       Detección, biblioteca, reglas de red y procesamiento oculto
gallery/        Búsqueda de imágenes, filtros y opciones de descarga
shared/         Controles comunes, diagnóstico y creación de ZIP
lib/            Librerías de terceros incluidas
docs/           Política de privacidad, avisos y capturas
```

La galería usa Preact, Hooks, Signals, HTM y noUiSlider. La extensión incluye también js-cookie y MP4Box.js. Consulta los [créditos y las licencias de los componentes](docs/PRIVACY.html).

</details>

## Licencia

[Licencia MIT](LICENSE) · Copyright © 2026 Hydza
