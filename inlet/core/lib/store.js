'use strict';
// Where Inlet keeps its connections, their state and their job history: JSON
// files in the extension's own folder (api.storagePath). Secrets are not in
// these files: they go to Studio's keystore, and the files hold a placeholder.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_JOBS = 50;
const MAX_LOG_LINES = 400;

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    return fallback;
  }
};

// Writes through a temporary file, so a crash never leaves half a file.
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
};

const safeId = (id) => {
  if (!/^[a-zA-Z0-9-]+$/.test(String(id))) throw new Error(`Not an Inlet connection id: ${id}`);
  return id;
};

const createStore = (folder) => {
  const connectionsFile = path.join(folder, 'connections.json');
  const stateFile = (id) => path.join(folder, 'state', `${safeId(id)}.json`);
  const jobsFile = (id) => path.join(folder, 'jobs', `${safeId(id)}.json`);

  const list = () => readJson(connectionsFile, []);
  const get = (id) => list().find((c) => c.id === id);

  const save = (connection) => {
    const all = list();
    const at = new Date().toISOString();
    const id = connection.id || crypto.randomUUID();
    const existing = all.find((c) => c.id === id);
    const saved = { ...existing, ...connection, id, createdAt: (existing && existing.createdAt) || at, updatedAt: at };
    writeJson(connectionsFile, existing ? all.map((c) => (c.id === id ? saved : c)) : [...all, saved]);
    return saved;
  };

  const remove = (id) => {
    writeJson(connectionsFile, list().filter((c) => c.id !== id));
    for (const file of [stateFile(id), jobsFile(id)]) fs.rmSync(file, { force: true });
  };

  const getState = (id) => readJson(stateFile(id), { streams: {} });
  const setState = (id, state) => writeJson(stateFile(id), state);
  const resetState = (id, streamKeys) => {
    if (!streamKeys) return setState(id, { streams: {} });
    const state = getState(id);
    for (const key of streamKeys) delete state.streams[key];
    return setState(id, state);
  };

  const listJobs = (id) => readJson(jobsFile(id), []);
  const saveJob = (id, job) => {
    const trimmed = { ...job, logs: (job.logs || []).slice(-MAX_LOG_LINES) };
    const jobs = listJobs(id).filter((j) => j.id !== job.id);
    writeJson(jobsFile(id), [trimmed, ...jobs].slice(0, MAX_JOBS));
    return trimmed;
  };

  return { list, get, save, remove, getState, setState, resetState, listJobs, saveJob };
};

module.exports = { createStore, readJson, writeJson };
