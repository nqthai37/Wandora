// Writes the forecast the website falls back to, for forecast.yml:
//   node scripts/fetch-forecast.mjs <file>
import { writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { downloadForecast, readForecast } from "../src/shared/forecast.ts";

const file = process.argv[2];
if (!file) throw new Error("Name the file to write.");
const TRIES = 5;
let hours;
for (let i = 1; !hours; i++) {
  try {
    hours = await downloadForecast();
  } catch (error) {
    if (i === TRIES) throw error;
    console.error(`Try ${i} of ${TRIES}: ${error.message}`);
    // The service counts requests by the minute.
    await wait(61_000);
  }
}
const forecast = readForecast({ at: new Date().toISOString(), hours });
if (!forecast) throw new Error("The service sent an incomplete forecast.");
writeFileSync(file, JSON.stringify(forecast) + "\n");
console.log(`${Object.keys(forecast.hours).length} hours at ${forecast.at}`);
