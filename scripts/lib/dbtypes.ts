// Same value types from node-postgres and PGlite, so customer fingerprints match on the Mac and on the agency PC:
// dates / timestamps / numeric / bigint as their exact text.
import pg from 'pg';
const asText = (v: string) => v;
export const TEXT_TYPES = { 1082: asText, 1114: asText, 1184: asText, 1700: asText, 20: asText } as Record<number, (v: string) => unknown>;
export function usePgTextTypes() { for (const [oid, fn] of Object.entries(TEXT_TYPES)) pg.types.setTypeParser(Number(oid), fn as any); }
