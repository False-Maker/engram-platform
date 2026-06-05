import z from "zod";

declare const providerIdBrand: unique symbol;
declare const modelIdBrand: unique symbol;

export type ProviderID = string & { readonly [providerIdBrand]: "ProviderID" };
export type ModelID = string & { readonly [modelIdBrand]: "ModelID" };

export const ProviderID = {
  make(id: string): ProviderID {
    return id as ProviderID;
  },
  zod: z.string().pipe(z.custom<ProviderID>()) as z.ZodType<ProviderID>,
  opencode: "opencode" as ProviderID,
  anthropic: "anthropic" as ProviderID,
  openai: "openai" as ProviderID,
  google: "google" as ProviderID,
  googleVertex: "google-vertex" as ProviderID,
  githubCopilot: "github-copilot" as ProviderID,
  amazonBedrock: "amazon-bedrock" as ProviderID,
  azure: "azure" as ProviderID,
  openrouter: "openrouter" as ProviderID,
  mistral: "mistral" as ProviderID,
  gitlab: "gitlab" as ProviderID
};

export const ModelID = {
  make(id: string): ModelID {
    return id as ModelID;
  },
  zod: z.string().pipe(z.custom<ModelID>()) as z.ZodType<ModelID>
};
