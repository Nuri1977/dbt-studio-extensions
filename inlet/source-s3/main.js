'use strict';
// Main half of the Amazon S3 source for Rosetta Inlet. It plugs into the Inlet
// core (rosetta-studio.inlet), which must be installed and switched on first.

const { createS3Source } = require('./lib/s3Source');

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || inlet.apiVersion !== 1 || !inlet.kit || !inlet.kit.files) {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.1.0 or later is not running. Install it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerSource(createS3Source(inlet)));
};

exports.deactivate = () => {};
