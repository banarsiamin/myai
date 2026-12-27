'use strict';
/**
 * myai — VS Code / Antigravity extension (plain JS, bina build step).
 * Permanent install: myai.vsix ko Extensions -> Install from VSIX se lagao,
 * phir koi bhi purana project folder kholo aur "myai: Open Panel" chalao —
 * F5 ki zaroorat nahi. Backend Amin ke myai folder se chalta hai
 * (setting: myai.backendPath, default server http://127.0.0.1:3877);
 * backend band ho to panel me Start button dikhega.
 */
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const os = require('os');

let panel = null;
let backendTerminal = null;

function cfg(key) {
  // Nayi setting myai.* pehle, purani offlineAi.* bhi chalegi (purane user ke liye).
  const a = vscode.workspace.getConfiguration('myai').get(key);
  if (a !== undefined && a !== null && a !== '') return a;
  return vscode.workspace.getConfiguration('offlineAi').get(key);
}
function backendUrl() {
  return String(cfg('backendUrl') || 'http://127.0.0.1:3877').replace(/\/$/, '');
}
function model() { return cfg('model') || 'qwen3:8b'; }
function coderModel() { return cfg('coderModel') || 'qwen2.5-coder:7b'; }
function currentWorkspace() {
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length ? folders[0].uri.fsPath : null;
}
/** Backend (myai folder) kahan hai — setting, phir aam jagah khud dhoondho. */
function backendPath(context) {
  const set = cfg('backendPath');
  const candidates = [
    set ? String(set).replace(/^~(?=\/|$)/, os.homedir()) : null,
    context && context.extensionPath, // F5 dev mode: extension folder hi myai hai
    '/Applications/XAMPP/xamppfiles/htdocs/myai',
    path.join(os.homedir(), 'myai'),
    path.join(os.homedir(), 'Documents', 'myai'),
    currentWorkspace()
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'backend', 'server.js'))) return dir;
    } catch (_) { /* agla try karo */ }
  }
  return null;
}
async function backendRunning() {
  try {
    const res = await fetch(backendUrl() + '/health',
      { signal: AbortSignal.timeout(2500) });
    return res.ok;
  } catch (_) { return false; }
}
async function api(pathname, options = {}) {
  let res;
  try {
    res = await fetch(backendUrl() + pathname, {
      headers: { 'Content-Type': 'application/json' }, ...options });
  } catch (_) {
    throw new Error('myai backend band hai (' + backendUrl() + '). ' +
      'Command palette se "myai: Start Backend" chalao, ya Desktop par MyAI.command double-click karo.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.setup || `Backend HTTP ${res.status}`);
  return data;
}

function openPanel(context) {
  if (panel) { panel.reveal(); return; }
  panel = vscode.window.createWebviewPanel('offlineAi', 'myai',
    vscode.ViewColumn.One, { enableScripts: true, retainContextWhenHidden: true });
  const htmlPath = path.join(context.extensionPath, 'media', 'panel.html');
  const ws = currentWorkspace();
  panel.webview.html = fs.readFileSync(htmlPath, 'utf8')
    .replaceAll('__BACKEND_URL__', backendUrl())
    .replaceAll('__MODEL__', model())
    .replaceAll('__WORKSPACE__', ws ? path.basename(ws) + ' (' + ws + ')' : 'koi folder khula nahi hai');
  panel.onDidDispose(() => { panel = null; });
  panel.webview.onDidReceiveMessage(async msg => {
    if (msg.type === 'openOutput') {
      vscode.env.openExternal(vscode.Uri.parse(backendUrl() + '/#output'));
    }
    if (msg.type === 'openFile' && msg.file) {
      const full = path.join(context.extensionPath, msg.file);
      if (fs.existsSync(full)) {
        const doc = await vscode.workspace.openTextDocument(full);
        vscode.window.showTextDocument(doc);
      } else {
        vscode.window.showInformationMessage('File: ' + full);
      }
    }
    if (msg.type === 'info') vscode.window.showInformationMessage(msg.text);
    if (msg.type === 'startBackend') startBackend(context);
    if (msg.type === 'openSettings') {
      vscode.commands.executeCommand('workbench.action.openSettings', 'myai.backendPath');
    }
  });
}

async function startBackend(context) {
  if (await backendRunning()) {
    vscode.window.showInformationMessage('✅ myai backend pehle se chal raha hai: ' + backendUrl());
    return;
  }
  let dir = backendPath(context);
  if (!dir) {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
      openLabel: 'myai folder chuno (jisme backend/server.js hai)',
      title: 'myai backend folder kahan hai?' });
    if (!picked || !picked.length) {
      vscode.window.showWarningMessage(
        'myai folder nahi mila. Settings me myai.backendPath me apne myai folder ka path dalo ' +
        '(jaise /Applications/XAMPP/xamppfiles/htdocs/myai), ya Desktop par MyAI.command double-click karo.');
      return;
    }
    dir = picked[0].fsPath;
    if (!fs.existsSync(path.join(dir, 'backend', 'server.js'))) {
      vscode.window.showErrorMessage('Is folder me backend/server.js nahi hai: ' + dir + ' — sahi myai folder chuno.');
      return;
    }
    await vscode.workspace.getConfiguration('myai')
      .update('backendPath', dir, vscode.ConfigurationTarget.Global);
  }
  if (!backendTerminal || backendTerminal.exitStatus) {
    backendTerminal = vscode.window.createTerminal({ name: 'myai Backend', cwd: dir });
    backendTerminal.sendText(fs.existsSync(path.join(dir, 'start.sh'))
      ? 'bash start.sh' : 'node backend/server.js');
  }
  backendTerminal.show();
  vscode.window.showInformationMessage('myai backend start ho raha hai (' + dir + ') — kuch second me panel refresh karo.');
}

async function workspaceFileList(limit = 200) {
  const uris = await vscode.workspace.findFiles(
    '**/*.{js,jsx,ts,tsx,php,py,html,css,json,md,sql}',
    '**/{node_modules,vendor,.git,dist,build}/**', limit);
  return uris.map(u => vscode.workspace.asRelativePath(u));
}

/** Diff preview dikhao, Apply/Reject user se poochho, tabhi WorkspaceEdit lagao. */
async function proposeEdit(editor, range, proposed, label) {
  const original = editor.document.getText(range);
  if (original.trim() === proposed.trim()) {
    vscode.window.showInformationMessage('Model ne koi badlav nahi diya.');
    return false;
  }
  const ext = path.extname(editor.document.fileName) || '.txt';
  const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'offline-ai-'));
  const origFile = path.join(tmpDir, 'original' + ext);
  const propFile = path.join(tmpDir, 'proposed' + ext);
  fs.writeFileSync(origFile, original);
  fs.writeFileSync(propFile, proposed);
  await vscode.commands.executeCommand('vscode.diff',
    vscode.Uri.file(origFile), vscode.Uri.file(propFile), label + ' — diff preview');
  const choice = await vscode.window.showInformationMessage(
    label + ': badlav lagau?', { modal: false }, 'Apply', 'Reject');
  if (choice !== 'Apply') return false;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(editor.document.uri, range, proposed);
  const ok = await vscode.workspace.applyEdit(edit);
  if (ok) vscode.window.showInformationMessage('Badlav lag gaya. Ctrl/Cmd+Z se undo kar sakte ho.');
  return ok;
}

async function inlineEdit(instructionPreset) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) { vscode.window.showErrorMessage('Pehle ek file kholo.'); return; }
  const selection = editor.selection;
  const hasSelection = !selection.isEmpty;
  const range = hasSelection ? selection
    : new vscode.Range(editor.document.positionAt(0), editor.document.positionAt(editor.document.getText().length));
  const instruction = instructionPreset || await vscode.window.showInputBox({
    prompt: hasSelection ? 'Selected code ke saath kya karu?' : 'Poori file ke saath kya karu?' });
  if (!instruction) return;
  try {
    const data = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Coder model soch raha hai…' },
      () => api('/code/edit', { method: 'POST', body: JSON.stringify({
        instruction, fileName: vscode.workspace.asRelativePath(editor.document.uri),
        code: editor.document.getText(), selection: hasSelection ? editor.document.getText(selection) : '',
        model: coderModel() }) }));
    await proposeEdit(editor, range, data.proposed, 'Inline Edit');
  } catch (e) { vscode.window.showErrorMessage('Inline edit fail: ' + e.message); }
}

async function agentMode() {
  const task = await vscode.window.showInputBox({ prompt: 'Agent ko task do (jaise: login form me validation jodo)' });
  if (!task) return;
  try {
    const files = await workspaceFileList();
    const data = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Agent plan bana raha hai…' },
      () => api('/code/agent-plan', { method: 'POST', body: JSON.stringify({
        task, workspaceFiles: files, model: coderModel() }) }));
    const plan = data.plan;
    const doc = await vscode.workspace.openTextDocument({
      content: '# Agent Plan\n\n' + plan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n') +
        '\n\n## Edits\n' + plan.edits.map(e => `- ${e.file}: ${e.instruction}`).join('\n') +
        '\n\n## Commands (approval ke baad hi chalenge)\n' +
        plan.commands.map(c => `- \`${c.command}\` — ${c.why}`).join('\n'),
      language: 'markdown' });
    await vscode.window.showTextDocument(doc);
    // Har edit: diff approval ke baad hi
    for (const e of plan.edits) {
      const proceed = await vscode.window.showInformationMessage(
        `Edit proposal: ${e.file} — ${e.instruction}`, 'Diff dekho', 'Skip');
      if (proceed !== 'Diff dekho') continue;
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || !folders.length) break;
      const uri = vscode.Uri.joinPath(folders[0].uri, e.file);
      let editor;
      try {
        const d = await vscode.workspace.openTextDocument(uri);
        editor = await vscode.window.showTextDocument(d);
      } catch (_) {
        vscode.window.showWarningMessage('File nahi khuli: ' + e.file + ' (nayi file hai to pehle banao)');
        continue;
      }
      const range = new vscode.Range(editor.document.positionAt(0),
        editor.document.positionAt(editor.document.getText().length));
      const res = await api('/code/edit', { method: 'POST', body: JSON.stringify({
        instruction: e.instruction, fileName: e.file, code: editor.document.getText(), model: coderModel() }) });
      await proposeEdit(editor, range, res.proposed, 'Agent Edit: ' + e.file);
    }
    // Har command: explicit approval, kabhi auto-run nahi
    for (const c of plan.commands) {
      const run = await vscode.window.showWarningMessage(
        `Terminal command chalau? ${c.command} (${c.why})`, { modal: true }, 'Chalao', 'Mat chalao');
      if (run === 'Chalao') {
        const term = vscode.window.createTerminal('myai Agent');
        term.show(); term.sendText(c.command);
      }
    }
  } catch (e) { vscode.window.showErrorMessage('Agent fail: ' + e.message); }
}


/** v1.2 coding session flow: plan/diff doc -> Approve -> files -> commands -> fix loop */
async function showSessionDoc(session, extra) {
  const lines = ['# myai Coding Agent — ' + session.kind + ' · ' + session.project,
    'Status: ' + session.status + ' · Iteration ' + session.iteration + '/' + session.maxIterations +
    ' · Source: ' + (session.source || ''), '', session.summary || '', session.note ? '⚠️ ' + session.note : '',
    '', '## Steps', ...(session.steps || []).map((st, i) => (i + 1) + '. ' + st), ''];
  for (const f of session.files || []) lines.push('## ' + f.path + (f.isNew ? ' (nayi file)' : ''), '```diff', f.diff || '', '```', '');
  if ((session.commands || []).length) {
    lines.push('## Commands (approval ke baad hi chalenge)');
    for (const c of session.commands) lines.push('- `' + c.command + '` — ' + (c.why || ''));
  }
  if ((session.dependencies || []).length) {
    lines.push('', '## 📦 Nayi library — Approve install ke baad hi download hogi');
    for (const d of session.dependencies) {
      if (!d.package) { lines.push('- ⚠️ ' + (d.note || d.evidence || '')); continue; }
      lines.push('- **' + d.package + '@' + d.version + '** (' + d.ecosystem + ') — ' + d.why,
        '  Licence: ' + d.licence + ' · Size approx: ' + d.sizeApprox + ' · Status: ' + d.status,
        '  Command: `' + d.command + '` · Rollback: `' + d.rollback + '`',
        ...((d.warnings || []).map(w => '  ' + w)),
        ...((d.alternatives || []).map(a => '  Alternative: ' + a.name + ' — ' + a.note)));
    }
  }
  if (extra) lines.push('', '## Result', extra);
  const doc = await vscode.workspace.openTextDocument({ content: lines.join('\n'), language: 'markdown' });
  await vscode.window.showTextDocument(doc);
}
async function codingFlow(pathname, body, title) {
  const cfgAll = { get: k => cfg(k) }; const cfg = cfgAll;
  let data = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title },
    () => api(pathname, { method: 'POST', body: JSON.stringify({
      maxIterations: cfg.get('maxFixIterations') || 3,
      explainLanguage: cfg.get('explainLanguage') || 'hinglish', model: coderModel(), ...body }) }));
  let session = data.session;
  // Loop: diff approve -> apply -> command approve -> run -> error ho to fix diff phir se
  for (let guard = 0; guard < 12; guard++) {
    await showSessionDoc(session, data.next || '');
    if (session.status === 'done' || session.status === 'stopped' || session.status === 'needs-human') break;
    const actions = [];
    const pendingDeps = (session.dependencies || []).filter(d => d.package &&
      ['pending-approval', 'queued-online', 'failed'].includes(d.status));
    if (pendingDeps.length) actions.push('📦 Library install karo (' + pendingDeps.length + ', approve)');
    if ((session.files || []).length) actions.push('✅ Files lagao (approve)');
    if ((session.commands || []).length) actions.push('▶️ Commands chalao (approve)');
    actions.push('⏹ Stop');
    const choice = await vscode.window.showInformationMessage(
      'myai: ' + session.kind + ' — aage kya karu? (bina approval kuch nahi hoga)', ...actions);
    if (!choice || choice === '⏹ Stop') {
      data = await api('/code/sessions/' + session.id + '/stop', { method: 'POST', body: '{}' });
      session = data.session; await showSessionDoc(session, 'Session stop kar diya.');
      break;
    }
    if (choice.startsWith('📦')) {
      for (const d of pendingDeps) {
        let extraApproval = false;
        if (d.needsExtraApproval) {
          const ok = await vscode.window.showWarningMessage(
            '⚠️ ' + d.package + ' par shak/typosquat warning hai:\n' + (d.warnings || []).join('\n') +
            '\nNaam pakka check kar liya?', { modal: true }, 'Haan, extra approval', 'Mat karo');
          if (ok !== 'Haan, extra approval') continue;
          extraApproval = true;
        }
        const go = await vscode.window.showInformationMessage(
          '📦 ' + d.package + '@' + d.version + ' (' + d.ecosystem + ') install karu? ' + d.why +
          ' Licence: ' + d.licence + ', size approx ' + d.sizeApprox + '. Command: ' + d.command,
          { modal: true }, '✅ Approve install', '❌ Reject');
        if (go === '❌ Reject') {
          const r = await api('/code/deps/' + d.id + '/reject', { method: 'POST', body: '{}' });
          vscode.window.showInformationMessage(r.note); d.status = 'rejected'; continue;
        }
        if (go !== '✅ Approve install') continue;
        const r = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: d.package + ' download + install ho raha hai…' },
          () => api('/code/deps/install', { method: 'POST',
            body: JSON.stringify({ requestId: d.id, approved: true, extraApproval }) }));
        d.status = r.proposal.status;
        await showSessionDoc(session, r.note + '\n\n' + (r.log || []).join('\n'));
      }
      continue;
    }
    if (choice.startsWith('✅')) {
      data = await api('/code/sessions/' + session.id + '/apply',
        { method: 'POST', body: JSON.stringify({ approved: true }) });
      session = data.session;
      vscode.window.showInformationMessage('Files lag gayi: ' + data.projectDir +
        (data.previewUrl ? ' · Preview: ' + backendUrl() + data.previewUrl : ''));
      if (data.previewUrl) vscode.env.openExternal(vscode.Uri.parse(backendUrl() + data.previewUrl));
      continue;
    }
    // commands: har batch explicit approval, dangerous backend block karega
    const cmds = session.commands.map(c => c.command).join('  &&  ');
    const run = await vscode.window.showWarningMessage(
      'Ye commands project folder me chalau? ' + cmds, { modal: true }, 'Chalao', 'Mat chalao');
    if (run !== 'Chalao') break;
    data = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Commands chal rahe hain…' },
      () => api('/code/sessions/' + session.id + '/run', { method: 'POST',
        body: JSON.stringify({ approved: true, model: coderModel() }) }));
    session = data.session;
    const log = (data.results || []).map(r => '$ ' + r.command + '\n' + (r.ok ? '✅ pass' : '❌ fail') +
      '\n' + (r.stdout || '') + (r.stderr || '')).join('\n\n');
    await showSessionDoc(session, log + (data.next ? '\n\n➡️ ' + data.next : ''));
    if (data.done) { vscode.window.showInformationMessage('🎉 Sab pass ho gaya!'); break; }
  }
  return session;
}
/**
 * Project chuno: khula hua purana project hi default hai (coding agent usi
 * folder me kaam karega), ya myai ke andar naya project.
 * Return: { name, root } — root null matlab myai workspace/projects/<name>.
 */
async function pickProject() {
  const ws = currentWorkspace();
  if (ws) {
    const pick = await vscode.window.showQuickPick([
      { label: '📂 Current project: ' + path.basename(ws), description: ws, root: ws },
      { label: '🆕 Naya project (myai ke andar)', description: 'workspace/projects/ me banega', root: null }
    ], { placeHolder: 'myai kis project me kaam kare?' });
    if (!pick) return null;
    if (pick.root) return { name: path.basename(ws), root: ws };
  }
  const name = await vscode.window.showInputBox({
    prompt: 'Naye project ka naam (myai ke workspace/projects/ ke andar banega)',
    value: ws ? path.basename(ws) : 'my-project' });
  return name ? { name, root: null } : null;
}

let completeTimer = null;
function registerAutocomplete(context) {
  const provider = {
    provideInlineCompletionItems(document, position, _ctx, token) {
      if (!cfg('enableAutocomplete')) return [];
      return new Promise(resolve => {
        clearTimeout(completeTimer);
        completeTimer = setTimeout(async () => {
          if (token.isCancellationRequested) return resolve([]);
          try {
            const prefix = document.getText(new vscode.Range(
              document.positionAt(Math.max(0, document.offsetAt(position) - 3000)), position));
            const suffix = document.getText(new vscode.Range(position,
              document.positionAt(Math.min(document.getText().length, document.offsetAt(position) + 500))));
            const data = await api('/code/complete', { method: 'POST', body: JSON.stringify({
              prefix, suffix, fileName: vscode.workspace.asRelativePath(document.uri), model: coderModel() }) });
            if (!data.completion) return resolve([]);
            resolve([new vscode.InlineCompletionItem(data.completion,
              new vscode.Range(position, position))]);
          } catch (_) { resolve([]); }
        }, 600); // debounce — M4 16GB par har keystroke par model nahi chalana
      });
    }
  };
  context.subscriptions.push(
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, provider));
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('offlineAi.openPanel', () => openPanel(context)),
    vscode.commands.registerCommand('offlineAi.startBackend', () => startBackend(context)),
    vscode.commands.registerCommand('offlineAi.chat', async () => {
      const message = await vscode.window.showInputBox({ prompt: 'Local model se kya poochna hai?' });
      if (!message) return;
      try {
        const data = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'myai soch raha hai…' },
          () => api('/chat', { method: 'POST', body: JSON.stringify({ message, model: model() }) }));
        const doc = await vscode.workspace.openTextDocument({ content: data.reply, language: 'markdown' });
        vscode.window.showTextDocument(doc);
      } catch (e) {
        vscode.window.showErrorMessage('Chat fail: ' + e.message + ' (Backend chalu hai? "myai: Start Backend")');
      }
    }),
    vscode.commands.registerCommand('offlineAi.createShort', async () => {
      const topic = await vscode.window.showInputBox({ prompt: 'Short ka topic likho (jaise: Dewas Tekri, kingfisher shikar)' });
      if (!topic) return;
      try {
        const data = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Short ban raha hai…', cancellable: false },
          () => api('/short', { method: 'POST', body: JSON.stringify({ topic, model: model() }) }));
        vscode.window.showInformationMessage(
          `Short taiyaar: ${data.title} (${data.durationSec}s) — ${data.video}` +
          (data.queueItem ? ` | Queue: ${new Date(data.queueItem.scheduledAt).toLocaleString()}` : ''));
        openPanel(context);
      } catch (e) {
        vscode.window.showErrorMessage('Short fail: ' + e.message + ' (Backend/FFmpeg check karo)');
      }
    }),
    vscode.commands.registerCommand('offlineAi.inlineEdit', () => inlineEdit()),
    vscode.commands.registerCommand('offlineAi.generateCode', async () => {
      const what = await vscode.window.showInputBox({ prompt: 'Kya code generate karu? (cursor/selection par lagega)' });
      if (what) inlineEdit('Yahan ye code generate karke do: ' + what);
    }),
    vscode.commands.registerCommand('offlineAi.fixError', async () => {
      const err = await vscode.window.showInputBox({ prompt: 'Error message paste karo' });
      if (err) inlineEdit('Is error ko fix karo: ' + err);
    }),
    vscode.commands.registerCommand('offlineAi.codeChat', async () => {
      const editor = vscode.window.activeTextEditor;
      const question = await vscode.window.showInputBox({ prompt: 'Codebase/file ke baare me sawaal' });
      if (!question) return;
      try {
        const data = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Coder model soch raha hai…' },
          async () => api('/code/chat', { method: 'POST', body: JSON.stringify({
            question,
            fileName: editor ? vscode.workspace.asRelativePath(editor.document.uri) : '',
            code: editor ? editor.document.getText() : '',
            selection: editor && !editor.selection.isEmpty ? editor.document.getText(editor.selection) : '',
            workspaceFiles: await workspaceFileList(), model: coderModel() }) }));
        const doc = await vscode.workspace.openTextDocument({ content: data.reply, language: 'markdown' });
        vscode.window.showTextDocument(doc);
      } catch (e) { vscode.window.showErrorMessage('Code chat fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.agentMode', () => agentMode()),
    vscode.commands.registerCommand('offlineAi.createImage', async () => {
      const topic = await vscode.window.showInputBox({ prompt: 'Image topic (ComfyUI offline)' }); if (!topic) return;
      try { const r = await api('/image/generate', { method:'POST', body: JSON.stringify({ topic }) }); vscode.window.showInformationMessage('myai image: ' + JSON.stringify(r).slice(0,300)); }
      catch (err) { vscode.window.showErrorMessage('myai: ' + err.message); } }),
    vscode.commands.registerCommand('offlineAi.createPost', async () => {
      const title = await vscode.window.showInputBox({ prompt: 'Post title (Hindi chalega)' }); if (!title) return;
      try { const r = await api('/post/create', { method:'POST', body: JSON.stringify({ title, topic: title, formats: ['1:1','4:5','9:16','16:9'] }) });
        vscode.window.showInformationMessage('myai post ban gaya: ' + JSON.stringify(r).slice(0,300)); }
      catch (err) { vscode.window.showErrorMessage('myai: ' + err.message); } }),
    vscode.commands.registerCommand('offlineAi.askDocs', async () => {
      const q = await vscode.window.showInputBox({ prompt: 'Apne documents par sawaal' }); if (!q) return;
      try { const r = await api('/rag/chat', { method:'POST', body: JSON.stringify({ question: q }) });
        const doc = await vscode.workspace.openTextDocument({ content: (r.answer||r.error||'') + '\n\nSources:\n' + JSON.stringify(r.sources||[],null,2), language:'markdown' });
        vscode.window.showTextDocument(doc); }
      catch (err) { vscode.window.showErrorMessage('myai: ' + err.message); } }),
    vscode.commands.registerCommand('offlineAi.health', async () => {
      try { const r = await api('/health');
        const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(r,null,2), language:'json' });
        vscode.window.showTextDocument(doc); }
      catch (err) { vscode.window.showErrorMessage('myai backend band hai? start.sh chalao. ' + err.message); } }),
    vscode.commands.registerCommand('offlineAi.autoVideo', async () => {
      const topic = await vscode.window.showInputBox({ prompt: 'Topic ya poora script likho — ek click me poora video banega (unlimited, koi token nahi)' });
      if (!topic) return;
      try {
        const r = await api('/video/auto', { method: 'POST',
          body: JSON.stringify({ topic, addToQueue: true, platforms: ['youtube', 'facebook', 'instagram'] }) });
        vscode.window.showInformationMessage('Auto video shuru ho gaya (job ' + r.job.id + ') — progress web app ke Auto Video tab me dekho: ' + backendUrl());
      } catch (e) { vscode.window.showErrorMessage('Auto video: ' + e.message + ' (backend chal raha hai kya? myai: Start Backend)'); }
    }),
    vscode.commands.registerCommand('offlineAi.liveVideo', async () => {
      const topic = await vscode.window.showInputBox({ prompt: 'Live moving video topic (script-wise scenes, har scene moving clip)' });
      if (!topic) return;
      const script = await vscode.window.showInputBox({ prompt: 'Hindi script (khaali chhodo to topic se banega)' });
      const mode = await vscode.window.showQuickPick(['mixed', 'stock', 'ai', 'parallax'], { placeHolder: 'Mode: mixed recommended (stock -> AI -> parallax fallback)' });
      if (!mode) return;
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'myai live video ban raha hai…' }, async () => {
        const r = await api('/video/live', { method: 'POST', body: JSON.stringify({ topic, script: script || topic, title: topic, mode, format: '9:16', addToQueue: true, platforms: ['youtube', 'facebook', 'instagram'] }) });
        vscode.window.showInformationMessage('Live video ready: ' + (r.job && r.job.output) + ' — queue me 1hr gap se jayega (YouTube/FB/IG).');
      });
    }),
    vscode.commands.registerCommand('offlineAi.visionImage', async () => {
      const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Images: ['png', 'jpg', 'jpeg', 'webp'] }, openLabel: 'Photo chuno (offline vision)' });
      if (!picked || !picked.length) return;
      const mode = await vscode.window.showQuickPick(['describe', 'ocr', 'thumbnail-review', 'image-to-prompt', 'document', 'error-explain', 'question'], { placeHolder: 'Photo ke saath kya karna hai?' });
      if (!mode) return;
      const editor = vscode.window.activeTextEditor;
      const codeContext = editor ? editor.document.getText().slice(0, 6000) : '';
      const r = await api(mode === 'error-explain' ? '/vision/screenshot-error' : '/vision/analyze', {
        method: 'POST', body: JSON.stringify({ imageFile: picked[0].fsPath, image: picked[0].fsPath, mode, codeContext }) });
      const doc = await vscode.workspace.openTextDocument({ content: (r.text || r.reply || '') + '\n\nEngine: ' + (r.engine || '') + ' Model: ' + (r.model || ''), language: 'markdown' });
      vscode.window.showTextDocument(doc);
    }),
    vscode.commands.registerCommand('offlineAi.audioLibrary', async () => {
      const q = await vscode.window.showInputBox({ prompt: 'Copyright-safe music/SFX search (Openverse CC)' });
      if (!q) return;
      const r = await api('/audio/search?q=' + encodeURIComponent(q));
      const items = (r.results || []).map(t => ({ label: t.title, description: (t.author || '') + ' · ' + (t.licence || t.license || ''), track: t }));
      if (!items.length) { vscode.window.showInformationMessage('Kuch nahi mila — English keywords try karo.'); return; }
      const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Library me download karne ke liye track chuno (licence save hoga)' });
      if (!picked) return;
      const out = await api('/audio/download', { method: 'POST', body: JSON.stringify({ item: picked.track }) });
      vscode.window.showInformationMessage('Audio library me save: ' + ((out.track && out.track.id) || out.file || 'done') + ' — Video tab me track ID use karo.');
    }),
    vscode.commands.registerCommand('offlineAi.voiceStudio', async () => {
      const text = await vscode.window.showInputBox({ prompt: 'Bolne wala text (Hindi Devanagari best)' });
      if (!text) return;
      const engine = await vscode.window.showQuickPick(['piper', 'kokoro', 'xtts', 'f5tts', 'say'], { placeHolder: 'Voice engine (piper licence-safe default; xtts/f5 non-commercial caution)' });
      if (!engine) return;
      const r = await api('/voice/studio/synthesize', { method: 'POST', body: JSON.stringify({ text, engine, language: 'hi' }) });
      vscode.window.showInformationMessage('Awaz ready: ' + r.file + ' (engine: ' + r.engine + ')' + ((r.warnings || []).length ? ' ⚠️ ' + r.warnings[0] : ''));
    }),
    vscode.commands.registerCommand('offlineAi.metaStatus', async () => {
      const r = await api('/meta/status');
      const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(r, null, 2), language: 'json' });
      vscode.window.showTextDocument(doc);
    }),

    vscode.commands.registerCommand('offlineAi.doWhatISay', async () => {
      const instruction = await vscode.window.showInputBox({
        prompt: 'Agent ko bolo kya karna hai (Hindi/Hinglish/English)',
        placeHolder: 'Jaise: login form validation ke saath banao aur test chalao' });
      if (!instruction) return;
      const project = await pickProject(); if (!project) return;
      try { await codingFlow('/code/agent/plan', { instruction, project: project.name, workspaceRoot: project.root }, 'Coding agent plan + diff bana raha hai…'); }
      catch (e) { vscode.window.showErrorMessage('Coding agent fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.designLayout', async () => {
      const preset = await vscode.window.showQuickPick(
        ['landing', 'saas', 'dashboard', 'ecommerce', 'portfolio', 'school', 'channel', 'mobile'],
        { placeHolder: 'Layout preset chuno' });
      if (!preset) return;
      const description = await vscode.window.showInputBox({ prompt: 'Layout kaisa ho? (jaise: Dewas coaching, courses + fees)' });
      const stack = await vscode.window.showQuickPick(['html', 'react'], { placeHolder: 'Stack' });
      const hindi = await vscode.window.showQuickPick(['English content', 'Hindi content'], { placeHolder: 'Content language' });
      const project = await pickProject(); if (!project) return;
      try { await codingFlow('/code/design', { preset, stack, description, name: project.name, project: project.name, workspaceRoot: project.root,
        hindi: hindi === 'Hindi content' }, 'Layout design ban raha hai…'); }
      catch (e) { vscode.window.showErrorMessage('Design fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.scaffoldProject', async () => {
      const type = await vscode.window.showQuickPick(
        ['php-mysql', 'laravel', 'node-express', 'react-vite', 'mern', 'python-fastapi'],
        { placeHolder: 'Project stack chuno' });
      if (!type) return;
      const project = await pickProject(); if (!project) return;
      const description = await vscode.window.showInputBox({ prompt: 'Project kya karega? (optional)' });
      try { await codingFlow('/code/scaffold', { type, name: project.name, project: project.name, workspaceRoot: project.root, description },
        'Project scaffold ban raha hai…'); }
      catch (e) { vscode.window.showErrorMessage('Scaffold fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.codeReview', async () => {
      const editor = vscode.window.activeTextEditor;
      const scope = await vscode.window.showQuickPick(
        ['Current file', 'Poora current project (khula folder)'], { placeHolder: 'Review kiska karu?' });
      if (!scope) return;
      try {
        let body;
        if (scope === 'Current file' && editor) {
          body = { code: editor.document.getText(), fileName: vscode.workspace.asRelativePath(editor.document.uri) };
        } else {
          const proj = await pickProject();
          if (!proj) return;
          body = { project: proj.name, workspaceRoot: proj.root };
        }
        const r = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Code review ho raha hai…' },
          () => api('/code/review', { method: 'POST', body: JSON.stringify(body) }));
        const lines = ['# Code Review — score ' + r.score + '/100',
          r.summary.total + ' findings (high ' + r.summary.high + ', medium ' + r.summary.medium +
          ', low ' + r.summary.low + ')', r.note || '', '',
          ...(r.findings || []).map(f => '- **' + f.severity.toUpperCase() + '** ' + f.file + ':' + f.line +
            ' — ' + f.message + '\n  Fix: ' + (f.fix || ''))];
        if (r.modelReview) lines.push('', '## Model review', r.modelReview);
        const doc = await vscode.workspace.openTextDocument({ content: lines.join('\n'), language: 'markdown' });
        vscode.window.showTextDocument(doc);
      } catch (e) { vscode.window.showErrorMessage('Review fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.fixErrorScreenshot', async () => {
      const picked = await vscode.window.showOpenDialog({ canSelectMany: false,
        filters: { Images: ['png', 'jpg', 'jpeg', 'webp'] }, openLabel: 'Error screenshot chuno' });
      if (!picked || !picked.length) return;
      const project = await pickProject(); if (!project) return;
      const buf = fs.readFileSync(picked[0].fsPath);
      const ext = path.extname(picked[0].fsPath).slice(1).replace('jpg', 'jpeg');
      try { await codingFlow('/code/fix', { project: project.name, workspaceRoot: project.root,
        imageBase64: 'data:image/' + ext + ';base64,' + buf.toString('base64') },
        'Screenshot padhkar fix bana raha hai…'); }
      catch (e) { vscode.window.showErrorMessage('Screenshot fix fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.installLibrary', async () => {
      const project = await pickProject(); if (!project) return;
      const mode = await vscode.window.showQuickPick(
        ['Project scan karo — missing library dhoondho', 'Package naam khud batao', 'Install history / queue dekho'],
        { placeHolder: 'Library install — bina approval kuch download nahi hoga' });
      if (!mode) return;
      try {
        if (mode.startsWith('Install history')) {
          const r = await api('/code/deps?project=' + encodeURIComponent(project.name));
          const lines = ['# myai Library History — ' + project.name, '',
            'Queue (net aane par): ' + (r.queued.length ? r.queued.map(q => q.package).join(', ') : 'khaali'), '',
            ...(r.history || []).map(h => '- ' + h.at + ' · ' + (h.action || 'install') + ' **' + h.package +
              '** (' + h.ecosystem + ') ' + (h.ok ? '✅' : '❌') + ' `' + h.command + '`')];
          const doc = await vscode.workspace.openTextDocument({ content: lines.join('\n'), language: 'markdown' });
          await vscode.window.showTextDocument(doc); return;
        }
        let proposals;
        if (mode.startsWith('Project scan')) {
          const r = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Missing library dhoondh raha hai…' },
            () => api('/code/deps/scan', { method: 'POST', body: JSON.stringify({ project: project.name, workspaceRoot: project.root }) }));
          proposals = r.proposals; vscode.window.showInformationMessage(r.note);
        } else {
          const ecosystem = await vscode.window.showQuickPick(['npm', 'pip', 'composer'], { placeHolder: 'Kahan se install karna hai?' });
          if (!ecosystem) return;
          const pkg = await vscode.window.showInputBox({ prompt: 'Package naam', placeHolder: 'axios / requests / guzzlehttp/guzzle' });
          if (!pkg) return;
          const devPick = await vscode.window.showQuickPick(['Normal dependency', 'Dev only (-D)'], { placeHolder: 'Type' });
          const r = await api('/code/deps/propose', { method: 'POST', body: JSON.stringify(
            { project: project.name, workspaceRoot: project.root, ecosystem, package: pkg.trim(), dev: devPick === 'Dev only (-D)' }) });
          proposals = [r.proposal];
        }
        // Har package: proposal dikhao -> Approve install / Reject / alternative
        await showSessionDoc({ kind: 'library', project: project.name, status: 'proposal', iteration: 0,
          maxIterations: 0, source: 'dependency-manager', summary: 'Nayi library proposal',
          steps: ['Har package ke liye alag approval lagega.'], files: [], commands: [],
          dependencies: proposals }, '');
        for (const d of proposals.filter(x => x.package && x.status === 'pending-approval')) {
          let extraApproval = false;
          if (d.needsExtraApproval) {
            const ok = await vscode.window.showWarningMessage('⚠️ ' + (d.warnings || []).join('\n'),
              { modal: true }, 'Naam check kar liya, extra approval', 'Mat karo');
            if (ok !== 'Naam check kar liya, extra approval') continue;
            extraApproval = true;
          }
          const go = await vscode.window.showInformationMessage(
            '📦 ' + d.package + '@' + d.version + ' (' + d.ecosystem + ') — ' + d.why +
            ' Licence: ' + d.licence + ', size approx ' + d.sizeApprox +
            ((d.alternatives || []).length ? '. Alternative: ' + d.alternatives.map(a => a.note).join('; ') : ''),
            { modal: true }, '✅ Approve install', '❌ Reject');
          if (go === '❌ Reject') {
            const r = await api('/code/deps/' + d.id + '/reject', { method: 'POST', body: '{}' });
            vscode.window.showInformationMessage(r.note); continue;
          }
          if (go !== '✅ Approve install') continue;
          const r = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: d.package + ' download + install ho raha hai…' },
            () => api('/code/deps/install', { method: 'POST',
              body: JSON.stringify({ requestId: d.id, approved: true, extraApproval }) }));
          vscode.window.showInformationMessage(r.note);
        }
      } catch (e) { vscode.window.showErrorMessage('Library install fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.studioPro', async () => {
      const pick = await vscode.window.showQuickPick(
        ['Project scan karo', 'Security audit', 'XAMPP check', 'Models + RAM dekho', 'Storyboard banao'],
        { placeHolder: 'myai Studio Pro v2 — kya karna hai?' });
      if (!pick) return;
      try {
        let data;
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (pick.startsWith('Project')) data = await api('/ide/index', { method: 'POST', body: JSON.stringify({ root }) });
        else if (pick.startsWith('Security')) data = await api('/ide/security', { method: 'POST', body: JSON.stringify({ root }) });
        else if (pick.startsWith('XAMPP')) data = await api('/ide/xampp');
        else if (pick.startsWith('Models')) data = await api('/models');
        else { const script = await vscode.window.showInputBox({ prompt: 'Script likho' }); if (!script) return;
          data = await api('/studio/storyboard', { method: 'POST', body: JSON.stringify({ script }) }); }
        const doc = await vscode.workspace.openTextDocument({ content: JSON.stringify(data, null, 2), language: 'json' });
        vscode.window.showTextDocument(doc);
      } catch (e) { vscode.window.showErrorMessage('Studio Pro fail: ' + e.message); }
    }),
    vscode.commands.registerCommand('offlineAi.openOutput', async () => {
      await vscode.env.openExternal(vscode.Uri.parse(backendUrl() + '/#output'));
    }),
    vscode.commands.registerCommand('offlineAi.showQueue', async () => {
      try {
        const data = await api('/queue');
        const lines = data.queue.length
          ? data.queue.map(q => `${q.scheduledAt}  [${q.status}]  ${q.title}  (${q.file})`).join('\n')
          : 'Queue khaali hai. Pehle ek Short banao.';
        const doc = await vscode.workspace.openTextDocument({ content: lines, language: 'plaintext' });
        vscode.window.showTextDocument(doc);
      } catch (e) {
        vscode.window.showErrorMessage('Queue fail: ' + e.message);
      }
    })
  );
  registerAutocomplete(context);
}
function deactivate() {}
module.exports = { activate, deactivate };
