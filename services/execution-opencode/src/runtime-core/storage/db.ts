import z from "zod";

import { NamedError } from "../util/named-error.js";

export const NotFoundError = NamedError.create(
  "NotFoundError",
  z.object({
    message: z.string()
  })
);

export namespace Database {}
