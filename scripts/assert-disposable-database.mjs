// Refuses any database URL that is not an explicitly disposable local PostgreSQL
// target. Used before any migration, seed or other destructive step in the
// Workbench release gate. Prints the database name when the target is accepted.
//   PERSONALHUB_GATE_DATABASE_URL=postgresql://... node scripts/assert-disposable-database.mjs
const raw = process.env.PERSONALHUB_GATE_DATABASE_URL ?? "";

function refuse(reason) {
  console.error(`Refusing destructive step: ${reason}`);
  process.exit(1);
}

let url;
try {
  url = new URL(raw);
} catch {
  refuse("PERSONALHUB_GATE_DATABASE_URL is missing or not a URL.");
}

const name = url.pathname.slice(1);
if (!["postgres:", "postgresql:"].includes(url.protocol))
  refuse("the URL must use the postgresql scheme.");
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  refuse(`host "${url.hostname}" is not loopback.`);
if (!/^personalhub_(visual|test)[a-z0-9_]*$/.test(name) || name.length > 63)
  refuse(
    `database "${name}" is not named personalhub_visual… or personalhub_test….`
  );
if (url.hash) refuse("the URL must not carry a fragment.");
for (const [key, value] of url.searchParams)
  if (key !== "schema" || value !== "public")
    refuse(`unexpected URL parameter "${key}".`);

console.log(name);
