'use strict';
// Main half of the DuckDB source for Rosetta Inlet. It plugs into the Inlet
// core (rosetta-studio.inlet), which must be installed and switched on first.

const { createDuckDBSource } = require('./lib/duckdbSource');

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || inlet.apiVersion !== 1) {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) is not running. Install it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerSource(createDuckDBSource({ inlet })));
};

exports.deactivate = () => {};
