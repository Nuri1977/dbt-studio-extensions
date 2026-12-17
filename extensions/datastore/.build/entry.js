// What vendor/datastore.js exports: the generated v1 DatastoreClient of
// the Cloud Datastore Node.js client (@google-cloud/datastore, which takes
// it from @google-cloud/datastore-api). It takes GQL (runQuery with a
// gqlQuery) and each call can be cancelled. Also gRPC's channel
// credentials (from google-gax), for the local emulator, which speaks plain
// gRPC without TLS, and the routing header that names the project and
// database of a call (the generated methods add it; the extension calls
// the client's inner calls, which can be cancelled, so it adds it itself).
// The package's own index is not bundled: at load it reads a .proto file
// from disk (for App Engine URL-safe keys), which a bundle does not have,
// and the extension needs only the generated client.
// GoogleAuth and JWT (google-auth-library) sign in with a service-account
// key that the extension has read and checked itself (a key file passed by
// name could also be another kind of credential, which the library would
// act on).
// All plain JavaScript: gRPC through @grpc/grpc-js, sign-in through
// google-auth-library.
const v1 = require('./node_modules/@google-cloud/datastore/build/src/v1/index.js');
const gax = require('google-gax');
const auth = require('google-auth-library');

module.exports = {
  DatastoreClient: v1.DatastoreClient,
  grpc: gax.grpc,
  routingHeader: gax.routingHeader,
  GoogleAuth: auth.GoogleAuth,
  JWT: auth.JWT,
  version: require('./node_modules/@google-cloud/datastore/package.json').version,
};
