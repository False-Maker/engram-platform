#!/usr/bin/env node

import process from "node:process";

import { main } from "../scripts/engram-platform-cli.js";

main(process.argv.slice(2))
  .then((code) => {
    process.exit(typeof code === "number" ? code : 0);
  })
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exit(1);
  });
