'use strict';
/**
 * The registry folder (projects.json and the themes): CLAUDE_CUSTOM_REGISTRY, else the repo's registry\. ONE place, read by each
 * host (host/host.js) and by Jiandu Home's card colours (app/main.js, app/home-look.js), so the two never drift (PR #289 Miguel S2).
 */
const path = require('path');

const REGISTRY_DIR = process.env.CLAUDE_CUSTOM_REGISTRY || path.join(__dirname, '..', 'registry');

module.exports = { REGISTRY_DIR };
