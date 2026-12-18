// @ts-check
import { App } from './components/App.js';
import html, { language, render } from './html.js';

document.documentElement.lang = language;
const main = /** @type {HTMLElement} */ (document.querySelector('main'));
render(html`<${App} />`, main);
