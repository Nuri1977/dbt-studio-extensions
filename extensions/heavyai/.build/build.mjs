// Rebuilds ../vendor/heavyai-thrift.js from the versions pinned in
// package.json:
//   npm ci --prefix .build && node .build/build.mjs
// The client is generated Thrift code and the Thrift library is plain
// JavaScript, so one CommonJS file for Node is enough. @heavyai/connector
// pins an older Thrift library for itself; the bundle uses the newer one in
// package.json for every `require('thrift')`, through thrift-shim.js. The
// licenses of the bundled packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'heavyai-thrift.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  plugins: [
    {
      name: 'thrift-shim',
      setup(b) {
        // Exactly `thrift` (the generated client's require), not its subpaths.
        b.onResolve({ filter: /^thrift$/ }, () => ({ path: path.join(here, 'thrift-shim.js') }));
      },
    },
    {
      // The Thrift library and node-int64 still call the deprecated
      // Buffer() constructor, which makes Node print a warning (DEP0005)
      // outside node_modules. The calls go to Buffer.alloc / Buffer.from,
      // which do the same.
      name: 'no-buffer-constructor',
      setup(b) {
        b.onLoad({ filter: /[\\/]node_modules[\\/](thrift|node-int64)[\\/].*\.js$/ }, async (args) => ({
          contents: (await fs.readFile(args.path, 'utf8')).replace(/\bnew Buffer\(/g, '__studioBuffer('),
          loader: 'js',
        }));
      },
    },
  ],
  // The bundled sources carry no license comments that esbuild keeps, so
  // their notices are written at the end of the file.
  footer: {
    js: [
      '/*',
      ' * thrift/ of @heavyai/connector 7.0.0 (the HeavyDB Thrift client, generated',
      ' * from HeavyDB\'s Thrift IDL): Copyright 2020 HEAVY.AI, Inc.',
      ' * Apache Thrift 0.23.0 (Node library): Copyright The Apache Software Foundation.',
      ' * Both are licensed under the Apache License, Version 2.0; you may not use',
      ' * these files except in compliance with the License. You may obtain a copy',
      ' * of the License at http://www.apache.org/licenses/LICENSE-2.0',
      ' * Unless required by applicable law or agreed to in writing, software',
      ' * distributed under the License is distributed on an "AS IS" BASIS, WITHOUT',
      ' * WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.',
      ' *',
      ' * node-int64 0.4.0: Copyright (c) 2014 Robert Kieffer. MIT License:',
      ' * Permission is hereby granted, free of charge, to any person obtaining a copy',
      ' * of this software and associated documentation files (the "Software"), to',
      ' * deal in the Software without restriction, including without limitation the',
      ' * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or',
      ' * sell copies of the Software, and to permit persons to whom the Software is',
      ' * furnished to do so, subject to the following conditions: The above copyright',
      ' * notice and this permission notice shall be included in all copies or',
      ' * substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",',
      ' * WITHOUT WARRANTY OF ANY KIND.',
      ' */',
    ].join('\n'),
  },
  banner: {
    js: [
      '// HeavyDB Thrift client (@heavyai/connector 7.0.0, thrift/) and Apache Thrift 0.23.0 bundled for the Rosetta Studio HEAVY.AI extension. Rebuilt by .build/build.mjs; do not edit.',
      'var __studioBuffer=function(a,b){return typeof a==="number"?Buffer.alloc(a):Buffer.from(a,b)};',
    ].join('\n'),
  },
});
