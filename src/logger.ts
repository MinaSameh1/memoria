import pino from "pino";
import { config } from "./config.js";

const usePretty =
  process.env.NODE_ENV === "development" &&
  config.logLevel !== "silent" &&
  process.stderr.isTTY;

export const logger = pino(
  { level: config.logLevel },
  usePretty
    ? pino.transport({
        target: "pino-pretty",
        options: { colorize: true, destination: 2 },
      })
    : pino.destination(2)
);
