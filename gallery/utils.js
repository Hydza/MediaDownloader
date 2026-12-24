// @ts-check
/** @type {(value: string) => string} */
export const removeSpecialCharacters = (value) => value.replace(/[<>:"|?*~]/g, '');

/** @type {<T>(values: T[]) => T[]} */
export const unique = (values) => [...new Set(values)];

// Signals
export const toggle = (/** @type {{ value: boolean }} */ signal) => () => (signal.value = !signal.value);

export const setToCheckboxValue = (/** @type {{ value: boolean }} */ signal) => (/** @type {Event} */ e) => {
	signal.value = /** @type {HTMLInputElement} */ (e.currentTarget).checked;
};

export const setToInvertedCheckboxValue = (/** @type {{ value: boolean }} */ signal) => (/** @type {Event} */ e) => {
	signal.value = !(/** @type {HTMLInputElement} */ (e.currentTarget).checked);
};
