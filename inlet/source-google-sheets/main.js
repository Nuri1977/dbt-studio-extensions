'use strict';
// Main half of the Google Sheets source for Rosetta Inlet. It plugs into the
// Inlet core (dbt-studio.inlet), which must be installed and switched on first.

const { createSheetsSource } = require('./lib/sheetsSource');

exports.activate = (api) => {
  const inlet = api.extensions.getExports('dbt-studio.inlet');
  if (!inlet || inlet.apiVersion !== 1 || !inlet.kit || !inlet.kit.http || !inlet.kit.files) {
    throw new Error('Rosetta Inlet (dbt-studio.inlet) 0.1.0 or later is not running. Install it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerSource(createSheetsSource(inlet)));
};

exports.deactivate = () => {};
