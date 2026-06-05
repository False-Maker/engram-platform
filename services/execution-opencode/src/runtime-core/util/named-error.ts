import z from "zod";

type AnySchema = z.ZodTypeAny;

export abstract class NamedError<Data = unknown, Name extends string = string> extends Error {
  readonly data: Data;
  override readonly name: Name;

  protected constructor(name: Name, data: Data, options?: ErrorOptions) {
    super(resolveMessage(data), options);
    this.name = name;
    this.data = data;
  }

  toObject(): NamedError.Object<Name, Data> {
    return {
      name: this.name,
      data: this.data
    };
  }
}

export namespace NamedError {
  export type Object<Name extends string = string, Data = unknown> = {
    name: Name;
    data: Data;
  };

  export interface Constructor<Name extends string, Schema extends AnySchema> {
    new (data: z.infer<Schema>, options?: ErrorOptions): NamedError<z.infer<Schema>, Name>;
    readonly Schema: z.ZodObject<{
      name: z.ZodLiteral<Name>;
      data: Schema;
    }>;
    isInstance(input: unknown): input is Object<Name, z.infer<Schema>>;
  }

  export function create<Name extends string, Schema extends AnySchema>(
    name: Name,
    data: Schema
  ): Constructor<Name, Schema> {
    const Schema = z
      .object({
        name: z.literal(name),
        data
      })
      .meta({
        ref: name
      });

    class GeneratedNamedError extends NamedError<z.infer<Schema>, Name> {
      static readonly Schema = Schema;

      static isInstance(input: unknown): input is Object<Name, z.infer<Schema>> {
        const candidate = input instanceof NamedError ? input.toObject() : input;
        return Schema.safeParse(candidate).success;
      }

      constructor(errorData: z.infer<Schema>, options?: ErrorOptions) {
        super(name, errorData, options);
      }
    }

    return GeneratedNamedError as unknown as Constructor<Name, Schema>;
  }

  export const Unknown = create(
    "UnknownError",
    z.object({
      message: z.string()
    })
  );
}

function resolveMessage(data: unknown): string {
  if (typeof data === "object" && data !== null && "message" in data) {
    const message = (data as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) {
      return message;
    }
  }

  return "NamedError";
}
