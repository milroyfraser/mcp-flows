// The card's page as one HTML file, because the client shows it in a frame that may load
// nothing from outside.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (name) => readFileSync(join(import.meta.dirname, "card", name), "utf8");

export const readCard = () => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Flows</title>
<style>
${read("page.css")}</style>
</head>
<body>
<main id="card" aria-live="polite"></main>
<script>
${read("page.js")}</script>
</body>
</html>
`;
