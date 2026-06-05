import z from "zod";

export namespace BusEvent {
  export type PropertiesSchema<Output = unknown> = z.ZodType<Output>;

  export interface Definition<Type extends string = string, Properties extends PropertiesSchema = PropertiesSchema> {
    type: Type;
    properties: Properties;
  }

  export type Payload<Def extends Definition = Definition> = {
    type: Def["type"];
    properties: z.output<Def["properties"]>;
  };

  export type Properties<Def extends Definition> = z.output<Def["properties"]>;

  const registry = new Map<string, Definition>();

  export function define<Type extends string, Properties extends PropertiesSchema>(
    type: Type,
    properties: Properties
  ): Definition<Type, Properties> {
    const result = {
      type,
      properties
    };

    registry.set(type, result);
    return result;
  }

  export function payloads() {
    const definitions = Array.from(registry.entries(), ([type, def]) =>
      z
        .object({
          type: z.literal(type),
          properties: def.properties
        })
        .meta({
          ref: `Event.${def.type}`
        })
    );

    if (definitions.length === 0) {
      return z.never().meta({
        ref: "Event"
      });
    }

    return z.discriminatedUnion("type", definitions as [any, ...any[]]).meta({
      ref: "Event"
    });
  }
}

export type BusEventDefinition = BusEvent.Definition;
export type BusEventPayload<Definition extends BusEventDefinition = BusEventDefinition> = BusEvent.Payload<Definition>;
