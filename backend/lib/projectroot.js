'use strict';
/**
 * myai project root resolver.
 * Default: myai ke andar workspace/projects/<project> (web app / naya project).
 * VS Code/Antigravity extension jab Amin ka purana (old) project khula ho to
 * workspaceRoot bhejta hai — tab wahi folder project banta hai, taaki coding
 * agent usi purane project me kaam kare. Safety: root/system/home folder
 * kabhi project nahi banega, folder asal me hona chahiye.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT } = require('./store');
const { slugify } = require('./util');

const PROJECTS_ROOT = path.join(ROOT, 'workspace', 'projects');
const BLOCKED = ['/', '/System', '/usr', '/bin', '/sbin', '/etc', '/private/etc',
  '/Applications', os.homedir()];
// In system folders ke andar bhi project nahi banega. (/Applications/XAMPP/htdocs
// wala Amin ka project allowed hai — sirf /Applications khud block hai.)
const BLOCKED_SUBTREES = ['/System', '/usr', '/bin', '/sbin', '/etc', '/private/etc'];

function resolveProjectDir(project, workspaceRoot) {
  if (workspaceRoot) {
    const dir = path.resolve(String(workspaceRoot));
    if (!path.isAbsolute(String(workspaceRoot)) || BLOCKED.includes(dir) ||
        BLOCKED_SUBTREES.some(b => dir.startsWith(b + path.sep))) {
      const e = new Error('Ye folder project nahi ban sakta (system/home folder): ' + dir);
      e.status = 400; throw e;
    }
    let st;
    try { st = fs.statSync(dir); } catch (_) {
      const e = new Error('Project folder nahi mila: ' + dir + ' — VS Code me sahi folder kholo.');
      e.status = 400; throw e;
    }
    if (!st.isDirectory()) {
      const e = new Error('Project path folder nahi hai: ' + dir); e.status = 400; throw e;
    }
    return dir;
  }
  const dir = path.resolve(PROJECTS_ROOT, slugify(project || 'my-project'));
  if (!dir.startsWith(PROJECTS_ROOT + path.sep)) {
    throw new Error('Project workspace/projects ke andar hi hoga');
  }
  return dir;
}

module.exports = { PROJECTS_ROOT, resolveProjectDir };
