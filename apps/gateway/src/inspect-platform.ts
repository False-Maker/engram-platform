import { createPlatformInspector } from "@engram/core-platform";

import {
  createGatewayEnvironment,
} from "./main.js";
import { populateGatewayDiagnosticSample } from "./diagnostic-sample.js";

const env = await createGatewayEnvironment();
const sample = await populateGatewayDiagnosticSample(env);

const inspector = createPlatformInspector(env.services);

const workspaceSnapshot = await inspector.inspectWorkspace(sample.workspaceId);
const analysisSnapshot = await inspector.inspectSession(sample.analysisSessionId);

console.log(
  JSON.stringify(
    {
      sample,
      workspaceSnapshot,
      analysisSnapshot
    },
    null,
    2
  )
);
