import type { Scenario } from '../shared/model';
import { scenarioSchema } from '../shared/schema';
export { questionSchema, roundSchema, settingsSchema, scenarioSchema } from '../shared/schema';
/** The seed loader and every editor/import route use one strict schema. */
export function validateScenario(value: unknown): Scenario { return scenarioSchema.parse(value) as Scenario; }
