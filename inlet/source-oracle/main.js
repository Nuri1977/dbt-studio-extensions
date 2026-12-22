'use strict';
// Main half of the Oracle source for Rosetta Inlet. It plugs into the
// Inlet core (rosetta-studio.inlet), which must be installed and switched on first.

const { createOracleSource } = require('./lib/oracleSource');

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || inlet.apiVersion !== 1 || !inlet.kit || !inlet.kit.createStudioSqlSource || !inlet.kit.pooledLogins) {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.3.0 or later is not running. Install it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerSource(createOracleSource(inlet)));
};

exports.deactivate = () => {};
