import { createInfoscreenHandler } from "../../server/infoscreen.mjs";

const keys = ["GITHUB_TOKEN", "DRAFTS_REPO", "DRAFTS_BRANCH"];
const env = Object.fromEntries(keys.map(key => [key, globalThis.Netlify?.env.get(key) ?? process.env[key]]));

export default createInfoscreenHandler(env);
export const config = { path: ["/api/infoscreen", "/api/infoscreen/weather", "/api/infoscreen/region", "/api/infoscreen/map"] };
