// What vendor/mssql.js exports: the mssql driver (tedious), the Azure
// identity credentials it signs in with, and MSAL for the browser sign-in.
const mssql = require('mssql');
const identity = require('@azure/identity');
const { PublicClientApplication } = require('@azure/msal-node');

module.exports = {
  mssql,
  identity: {
    ClientSecretCredential: identity.ClientSecretCredential,
    UsernamePasswordCredential: identity.UsernamePasswordCredential,
    AzureCliCredential: identity.AzureCliCredential,
    DefaultAzureCredential: identity.DefaultAzureCredential,
  },
  msal: { PublicClientApplication },
};
