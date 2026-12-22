'use strict';
// Main half of the Jira source for Rosetta Inlet. It plugs into the Inlet
// core (rosetta-studio.inlet), which must be installed and switched on first.

const { createJiraSource } = require('./lib/jiraSource');

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || inlet.apiVersion !== 1 || !inlet.kit || !inlet.kit.http) {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.1.0 or later is not running. Install it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerSource(createJiraSource(inlet)));
};

exports.deactivate = () => {};
