import { base } from "./api/clients/base";
import { provider } from "./api/clients/provider";
import { llm } from "./api/clients/llm";
import { media } from "./api/clients/media";
import { project } from "./api/clients/project";
import { crew } from "./api/clients/crew";
import { skill } from "./api/clients/skill";
import { production } from "./api/clients/production";
import { script } from "./api/clients/script";
import { render } from "./api/clients/render";
import { cost } from "./api/clients/cost";
import { character } from "./api/clients/character";
import { prefs } from "./api/clients/prefs";
import { demo } from "./api/clients/demo";

export * from "./api/types";
export type {
  CharacterApplyPreview,
  CharacterApplyResult,
  CharacterApplyUndoResult,
} from "./api/clients/character";
export type { EnvCheckFacts } from "./api/clients/base";
export { isTauri, assetUrl } from "./api/core";

/* ------------------------------------------------------------------ *
 * public api
 * ------------------------------------------------------------------ */
export const api = {
  ...base,
  ...provider,
  ...llm,
  ...media,
  ...project,
  ...crew,
  ...skill,
  ...production,
  ...script,
  ...render,
  ...cost,
  ...character,
  ...prefs,
  ...demo,
};
