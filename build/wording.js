/**
 * Wording access. All user/model-facing copy lives in
 * Config/custom_config.json#wording; source files carry no copy of their own.
 */
/** Read a dotted key from the wording tree; returns `fallback` when absent. */
export function wordingString(wording, key, fallback = '') {
    let current = wording;
    for (const part of key.split('.')) {
        if (current === null || typeof current !== 'object' || Array.isArray(current))
            return fallback;
        current = current[part];
    }
    return typeof current === 'string' ? current : fallback;
}
/** Replace `{name}` placeholders; unknown placeholders are left untouched. */
export function fillTemplate(template, values) {
    return template.replace(/\{(\w+)\}/g, (match, name) => {
        const value = values[name];
        return value === undefined ? match : String(value);
    });
}
