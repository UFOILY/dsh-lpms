/** Local-time formatting helpers (system time zone). */
function parts(now) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    });
    const map = {};
    for (const part of formatter.formatToParts(now))
        map[part.type] = part.value;
    return map;
}
/** YYYY-MM-DD in local time. */
export function localDate(now = new Date()) {
    const p = parts(now);
    return `${p.year}-${p.month}-${p.day}`;
}
/** YYYY-MM-DD HH:mm:ss in local time. */
export function localDateTime(now = new Date()) {
    const p = parts(now);
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
/** Local IANA time zone name (for DSH schedule daily rules); falls back to UTC. */
export function localTimeZone() {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    }
    catch {
        return 'UTC';
    }
}
