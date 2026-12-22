// UI half of the Apache Spark extension: the tile, form and icon of a Spark
// Thrift Server connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.spark',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'spark',
      displayName: 'Apache Spark',
      aliases: ['sparksql', 'spark-thrift'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'spark',
    };

    // Apache Spark's logo (the Spark star), from the Simple Icons set
    // (simpleicons.org, CC0), in the Apache Spark orange #E25A1C.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2OCIgaGVpZ2h0PSIzNiIgdmlld0JveD0iMCAwIDY4IDM2Ij4KICAgIDxnIGZpbGw9Im5vbmUiIGZpbGwtcnVsZT0iZXZlbm9kZCI+CiAgICAgICAgPHBhdGggZmlsbD0iI0UyNUExQyIgZD0iTTYyLjA2MSAxNy4yNDNjLS4wNTguMTIzLS4wODUuMTg2LS4xMTcuMjQ1LS44NSAxLjU5NC0xLjY5OCAzLjE5LTIuNTU1IDQuNzgtLjA4Ny4xNTktLjA3Ni4yNTQuMDQyLjM5IDEuMzUyIDEuNTU4IDIuNjk3IDMuMTIyIDQuMDQ0IDQuNjg1LjA0Ny4wNTQuMDkuMTEzLjEwOC4yMS0uMzk0LS4xMDEtLjc4OC0uMjAxLTEuMTgxLS4zMDQtMS42MzQtLjQyNy0zLjI2OC0uODUzLTQuOS0xLjI4NS0uMTUyLS4wNC0uMjIxLjAwMy0uMjk3LjEyOC0uOTI3IDEuNTI4LTEuODYgMy4wNTMtMi43OTIgNC41NzgtLjA0OC4wOC0uMS4xNTctLjIwMi4yMjMtLjA3NS0uNDA3LS4xNTItLjgxNC0uMjI1LTEuMjIxbC0uNzc3LTQuMzE0Yy0uMDI4LS4xNTYtLjA2Ny0uMzEtLjA4LS40NjctLjAxNC0uMTQ4LS4wOS0uMjAzLS4yMjctLjI0NS0xLjkyNS0uNTk2LTMuODQ4LTEuMTk4LTUuNzcyLTEuOC0uMDg0LS4wMjYtLjE2Ny0uMDYtLjI1Ny0uMTQxbDQuNzQ0LTEuODZjLS4wNTgtLjA0NS0uMDk2LS4wOC0uMTM4LS4xMDgtLjk4NC0uNjI4LTEuOTctMS4yNTMtMi45NS0xLjg4NC0uMTE4LS4wNzUtLjIxMS0uMDg2LS4zNDMtLjAyNy0xLjE3NS41MjEtMi4zNTUgMS4wMzMtMy41MzEgMS41NTItLjUyOS4yMzMtMS4wMDQuNTQyLTEuMzc0Ljk4OC0uODM3IDEuMDEtLjY3MiAyLjE1OC40NDMgMi44Ni4zNjUuMjMuNzguNDAxIDEuMTkyLjUzNCAxLjg4Ni42MDYgMy43NzkgMS4xOSA1LjY3IDEuNzc3LjE1OS4wNDkuMjMzLjExOS4yNjIuMjg4LjI1MiAxLjQ0LjUxNCAyLjg3Ny43NzYgNC4zMTUuMTQxLjc2OC4yMTYgMS41NTcuNTk1IDIuMjYuMTQ2LjI3Mi4zMi41MzcuNTI4Ljc2NC43NS44MjIgMS43OTkuODU0IDIuNTkzLjA3LjI2OC0uMjY0LjQ5OC0uNTc2LjY5OC0uODk1Ljg3NC0xLjQwNyAxLjczNS0yLjgyMyAyLjU5LTQuMjQuMTAyLS4xNjkuMTkzLS4yMDIuMzgtLjE1MyAyLjExLjU1OCA0LjIyMiAxLjEwNyA2LjMzMyAxLjY1Ny40MzYuMTE0Ljg3Ni4xNTUgMS4zMjMuMDczLjk3NC0uMTggMS40LS45MSAxLjA3LTEuODM4LS4xNS0uNDIyLS40MDktLjc4LS43LTEuMTE2LTEuNDczLTEuNzEtMi45NDQtMy40Mi00LjQyMi01LjEyNS0uMTIxLS4xNC0uMTI0LS4yNC0uMDQtLjM5Ni44ODItMS42NCAxLjc1Ni0zLjI4MyAyLjYzNC00LjkyNS4yMS0uMzkzLjM3LS44LjM3NS0xLjI1Mi4wMS0xLjAyNy0uNzUtMS44NjctMS43ODUtMi4wMTYtLjU4LS4wODQtMS4xMTguMDM4LTEuNjYuMjAzLTEuMzIzLjQwNC0yLjY0OC44LTMuOTc0IDEuMTkzLS4xMjMuMDM3LS4xNy4wODQtLjE5MS4yMTUtLjE1My45Mi0uMzE5IDEuODM4LS40OCAyLjc1Ny0uMDA0LjAyNS4wMDMuMDUyLjAwNy4xMDlsNC41NjMtMS4yNDIiIHRyYW5zZm9ybT0ibWF0cml4KDEgMCAwIC0xIDAgMzUuOTc0KSIvPgogICAgICAgIDxwYXRoIGZpbGw9IiMzQzNDM0IiIGQ9Ik01OS40ODMgMy44NDFjLTEuMTkzLjAwMi0yLjM4Ni4wMDgtMy41OC4wMDMtLjE1NyAwLS4yNDYuMDQ1LS4zMzQuMTc3LTEuNDEyIDIuMTIyLTIuODMgNC4yMzktNC4yNDggNi4zNTctLjA0NS4wNjgtLjA5My4xMzMtLjE3NC4yNDZsLS45MDItNi43NjdoLTMuMTI0Yy4wMzcuMy4wNjkuNTkuMTA3Ljg4LjMwNSAyLjI5Ni42MTEgNC41OTQuOTE4IDYuODkuMjkyIDIuMTk1LjU4MyA0LjM5Ljg4IDYuNTg1LjAwOS4wNjUuMDUzLjE0OC4xMDcuMTgzIDEuMDc1LjY5IDIuMTU0IDEuMzc2IDMuMjMyIDIuMDYyLjAxNi4wMS4wMzguMDExLjA5NC4wMjdsLS45NzQtNy4zMjQuMDM4LS4wMjYgNS4xMTMgNS41OS4xMzYtLjc3MmMuMTIxLS42OTguMjM3LTEuMzk2LjM2Ny0yLjA5Mi4wMjYtLjE0LS4wMTEtLjIyOC0uMTA2LS4zMjUtMS4wOTQtMS4xMy0yLjE4NS0yLjI2My0zLjI3Ni0zLjM5NmwtLjE0Ny0uMTU5Yy4wMzUtLjA1NS4wNjQtLjEwOC4xLS4xNTdsNS42NDctNy44MTRjLjAzNC0uMDQ4LjA4My0uMDg1LjEyNi0uMTI3di0uMDRNMjIuNDU1IDEwLjYxNGMtLjA0OC4yNC0uMDgyLjU5My0uMTkuOTIyLS41MjMgMS41OTItMi4xOCAyLjQ2NS0zLjg5NCAyLjA3MS0xLjg4LS40MzEtMy4yMjQtMS44OS0zLjQxOC0zLjc4Mi0uMTQ0LTEuNC42Mi0yLjc0OSAyLjA0MS0zLjI1NSAxLjE0NS0uNDA4IDIuMjQ3LS4yMzcgMy4yNy4zNjggMS4zNTguODAzIDIuMDkzIDEuOTk1IDIuMTkgMy42NzZ6bS04LjI1OC01LjkxN2MtLjA5My0uNjg1LS4xODItMS4zMy0uMjY4LTEuOTc3LS4xMTQtLjg1OC0uMjI4LTEuNzE3LS4zMzgtMi41NzYtLjAxMy0uMS0uMDQ0LS4xNDUtLjE1My0uMTQ0LS44NTguMDAzLTEuNzE2LjAwMy0yLjU3NC4wMDQtLjAyIDAtLjAzOS4wMS0uMDg1LjAyMy4wNTEuNDA2LjEwMi44MTIuMTU2IDEuMjE4LjE5IDEuNDI1LjM3OCAyLjg0OS41NyA0LjI3My4yMiAxLjYyOC4zOTQgMy4yNjQuNjc1IDQuODgyLjQ5OSAyLjg2NCAyLjk2MiA1LjMzMyA1Ljg1NCA1Ljk0OCAxLjY3Ni4zNTYgMy4yOC4xOTEgNC43NDMtLjc0IDEuNDYtLjkyNyAyLjI5Ny0yLjI3MyAyLjQ4OC0zLjk2Ny4yNy0yLjM5NC0uNjI0LTQuMzgyLTIuMzQ4LTYuMDI2LTEuMTMyLTEuMDgtMi40ODctMS43NjYtNC4wNS0xLjk5OC0xLjYxLS4yMzktMy4xMjQuMDI2LTQuNDgyLjk2Mi0uMDUuMDM0LS4xMDMuMDY0LS4xODguMTE4TTEyLjc5OCAxOC4zMDhsLTIuODIxLTIuMDcxYy0uMTUuMjMzLS4yODUuNDY2LS40NDIuNjgzLS40MDQuNTU3LS45MDYuOTczLTEuNjM3IDEuMDI0LS42MDcuMDQyLTEuMTI2LS4xNTYtMS41NC0uNTk3LS4zNy0uMzk1LS40MTgtLjk1Ny0uMDcyLTEuNDAzLjM4LS40OS43OTYtLjk1NiAxLjIyMS0xLjQxMS43MDUtLjc1MyAxLjQ0Mi0xLjQ3OCAyLjE0Mi0yLjIzNi42MzctLjY4OSAxLjE0NC0xLjQ2MiAxLjMwMS0yLjQwNC4xODctMS4xMi0uMDQtMi4xODctLjU3Ny0zLjE3MS0uOTk0LTEuODIyLTIuNTYtMi44OC00LjYyNi0zLjIxLS45MTMtLjE0Ni0xLjgyMy0uMTE3LTIuNzE0LjE0MkMxLjg1MSAzLjk5NyAxLjAzIDQuNzYuNSA1Ljg0LjMxMyA2LjIyLjE3IDYuNjI0IDAgNy4wMzNsMy4wNiAxLjYxNWMuMDM1LS4wODQuMDYtLjE1NC4wOTMtLjIyLjE3NC0uMzQzLjMxNy0uNzA3LjUzMi0xLjAyMy42MzktLjkzNyAxLjY3LTEuMjIyIDIuNzE4LS43Ni4yNjguMTIuNTI3LjI4OC43NDguNDguNjc1LjU5MS44MDEgMS40MTMuMzAyIDIuMTU2LS4yODcuNDI3LS42NDYuODEtLjk5NSAxLjE5My0uODM1LjkxNC0xLjcwNCAxLjgtMi41MiAyLjczLS41NjEuNjQyLS45NDMgMS4zOS0xLjA2NCAyLjI1LS4xMzIuOTM4LjA1OCAxLjgyMy41NTMgMi42MTMgMS4yMyAxLjk2MyAzLjAyIDIuOTg1IDUuMzg1IDIuOSAxLjM0OC0uMDQ4IDIuNDIyLS42NyAzLjI1Ni0xLjcwMy4yNDYtLjMwNi40NzgtLjYyNC43My0uOTU2TTM1LjY0OCA3Ljc2N2MtLjE1Ni0xLjE4My0uMzA0LTIuMzA3LS40NTgtMy40My0uMDA4LS4wNTctLjA1My0uMTM0LS4xMDItLjE1Ny0yLjMyOS0xLjA2My01LjM5NS0uOTE1LTcuMzA3IDEuMjI3LTEuMDI4IDEuMTUtMS40NTkgMi41MTYtMS4zOTQgNC4wMzYuMTQ5IDMuNTE3IDMuMTA1IDYuNTg3IDYuNjQxIDcuMDE2IDIuMDY2LjI1MSAzLjg3OC0uMyA1LjI3Ny0xLjg4Mi45NTMtMS4wNzggMS4zOTQtMi4zNjYgMS4zMjktMy43ODctLjA0My0uOTM4LS4xOTItMS44NzMtLjMxLTIuODA3LS4xNjgtMS4zMjMtLjM1Mi0yLjY0NS0uNTI5LTMuOTY3LS4wMDYtLjA0Ny0uMDE2LS4wOTQtLjAyNi0uMTUzaC0yLjc4NmMuMDM3LjMwNC4wNzEuNjAxLjExLjg5OC4yMDIgMS41MjcuNDI0IDMuMDUyLjYgNC41ODIuMTEuOTUyLjA0MSAxLjg5OC0uNCAyLjc4LS40Ny45MzktMS4yNTkgMS40MzUtMi4yOTUgMS41NDMtMi4xNDUuMjI0LTQuMTg2LTEuMjQ2LTQuNjQzLTMuMzI4LS4zMDItMS4zNzQuMTc0LTIuNjkxIDEuMjg0LTMuNDIgMS4wODEtLjcxIDIuMjQtLjcxMiAzLjQxOC0uMjUxLjU5OC4yMzMgMS4xMDcuNjAyIDEuNTkxIDEuMU00Ny4zNzggMTYuMTkybC0uMzgtMi44NDhjLS41OSAwLTEuMTY3LjAwMy0xLjc0NC0uMDAyLS40NjgtLjAwMy0uODk1LS4zMDEtMS4wMzYtLjczMi0uMDU1LS4xNjgtLjA3NS0uMzQ5LS4wOTktLjUyNi0uMjkzLTIuMTg3LS41ODMtNC4zNzQtLjg3NC02LjU2Mi0uMDc0LS41NTEtLjE0NS0xLjEwMy0uMjE5LTEuNjYzaC0yLjg5OWMuMDU0LjQyLjEwNS44MjguMTYgMS4yMzQuMTg4IDEuNDE4LjM3NiAyLjgzNS41NjcgNC4yNTIuMTY1IDEuMjI2LjMxMiAyLjQ1NS41MDcgMy42NzcuMjYgMS42MzggMS45MTIgMy4wOTMgMy41ODggMy4xNjQuOC4wMzUgMS42MDIuMDA2IDIuNDI5LjAwNiIgdHJhbnNmb3JtPSJtYXRyaXgoMSAwIDAgLTEgMCAzNS45NzQpIi8+CiAgICAgICAgPHBhdGggZmlsbD0iIzNDM0MzQiIgZmlsbC1ydWxlPSJub256ZXJvIiBkPSJNNjIuOSAzLjg1OXYxLjIwN2gtLjAwNmwtLjQ4LTEuMjA3aC0uMTU0bC0uNDggMS4yMDdoLS4wMDdWMy44NmgtLjI0MnYxLjQ0NmguMzczbC40MzgtMS4wOTkuNDMgMS4wOTloLjM3VjMuODU5aC0uMjQxem0tMi4xMjcgMS4yNTNWMy44NTloLS4yNDJ2MS4yNTNoLS40NnYuMTkzaDEuMTZ2LS4xOTNoLS40NThNMTYuNjgyIDIwLjMzOWguNzJsLS4xNyAxLjA3My0uNTUtMS4wNzN6bS44MzItLjY5NGgtMS4xOTZsLS4zOC0uNzM0aC0uODQ3bDEuODY4IDMuNDQzaC44MTdsLjYzNi0zLjQ0M2gtLjc4NWwtLjExMy43MzRNMjEuNzkzIDIxLjY2aC0uNDI2bC0uMTQzLS43OTRoLjQyNWMuMjU3IDAgLjQ2My4xNjYuNDYzLjQ4IDAgLjIwOC0uMTMuMzE0LS4zMTkuMzE0em0tMS4wMzIuNjk0aDEuMTJjLjU4NSAwIC45OTUtLjM0NS45OTUtLjkzNyAwLS43NDQtLjUzNC0xLjI0NS0xLjI5My0xLjI0NUgyMS4xbC0uMjI2LTEuMjZoLS43MjhsLjYxNSAzLjQ0Mk0yNS4zNTIgMjAuMzM5aC43MTlsLS4xNyAxLjA3My0uNTUtMS4wNzN6bS44MzEtLjY5NGgtMS4xOTVsLS4zOC0uNzM0aC0uODQ3bDEuODY4IDMuNDQzaC44MTZsLjYzNy0zLjQ0M2gtLjc4NmwtLjExMy43MzRNMzAuOTEyIDE5LjAzM2MtLjI0Ni0uMTExLS41MTgtLjE3OC0uNzktLjE3OC0uOTI0IDAtMS41MDUuNjg0LTEuNTA1IDEuNTQgMCAxLjA5My45MzUgMi4wMTUgMi4wNDQgMi4wMTUuMjc3IDAgLjUyOC0uMDY2LjczMy0uMTc3bC0uMTAyLS44MjZjLS4xNTQuMTY3LS40LjI4NC0uNzA5LjI4NC0uNjM2IDAtMS4yLS41NjgtMS4yLTEuMjI1IDAtLjUwMi4zMTgtLjg5Mi44Mi0uODkyLjMwOSAwIC42MDYuMTE3LjgwNi4yNzlsLS4wOTctLjgyTTM1LjM2NiAyMC4yOThMMzMuODQ3IDIwLjI5OCAzMy42IDE4LjkxMSAzMi44NzIgMTguOTExIDMzLjQ4NyAyMi4zNTQgMzQuMjE2IDIyLjM1NCAzMy45NyAyMC45OTIgMzUuNDg5IDIwLjk5MiAzNS43MzUgMjIuMzU0IDM2LjQ2NCAyMi4zNTQgMzUuODQ5IDE4LjkxMSAzNS4xMiAxOC45MTEgMzUuMzY2IDIwLjI5OE0zOC4wMzkgMTguOTExTDM4LjY1NSAyMi4zNTQgNDAuNTkgMjIuMzU0IDQwLjQ2NyAyMS42NiAzOS4yNiAyMS42NiAzOS4xMzggMjAuOTkyIDQwLjI0NiAyMC45OTIgNDAuMTIzIDIwLjI5OCAzOS4wMTQgMjAuMjk4IDM4Ljg5MSAxOS42MDUgNDAuMDk3IDE5LjYwNSAzOS45NzQgMTguOTExIDM4LjAzOSAxOC45MTEiIHRyYW5zZm9ybT0ibWF0cml4KDEgMCAwIC0xIDAgMzUuOTc0KSIvPgogICAgPC9nPgo8L3N2Zz4K';

    const DEFAULT_PORT = 10000;
    const DEFAULT_HTTP_PATH = 'cliservice';

    const TRANSPORT_OPTIONS = [
      { value: 'binary', label: 'Binary (Thrift over TCP)' },
      { value: 'http', label: 'HTTP (Thrift over HTTP)' },
    ];

    const AUTH_OPTIONS = [
      { value: 'none', label: 'User name only (NONE)', transports: ['binary', 'http'] },
      { value: 'ldap', label: 'User name and password (LDAP)', transports: ['binary', 'http'] },
      { value: 'nosasl', label: 'No SASL (NOSASL)', transports: ['binary'] },
      { value: 'token', label: 'Personal access token', transports: ['http'] },
    ];

    const authFieldsOf = (authType) => {
      switch (authType) {
        case 'ldap':
          return [
            { name: 'username', label: 'User', required: true },
            { name: 'password', label: 'Password', type: 'password', required: true },
          ];
        case 'token':
          return [{ name: 'token', label: 'Access token', type: 'password', required: true }];
        case 'nosasl':
          return [{ name: 'username', label: 'User', helperText: 'Optional: the session user (dbt needs one)' }];
        default:
          return [
            {
              name: 'username',
              label: 'User',
              required: true,
              helperText: 'Any name on a server without authentication (the default)',
            },
          ];
      }
    };

    const ADVANCED_FIELDS = [
      {
        name: 'catalog',
        label: 'Catalog',
        helperText: 'Optional (Spark 3.x catalogs, e.g. an Iceberg catalog). Empty: spark_catalog. dbt always uses the default catalog.',
      },
      {
        name: 'schemaFilter',
        label: 'Schemas shown in the Data tree',
        helperText: 'Optional: names separated by commas. Empty shows every schema.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'spark',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      transport: 'binary',
      httpPath: DEFAULT_HTTP_PATH,
      authType: 'none',
      username: '',
      password: '',
      token: '',
      ssl: false,
      trustServerCertificate: false,
      catalog: '',
      schema: 'default',
      schemaFilter: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-token-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. Secrets of other sign-ins are removed,
    // so an old password is not handed to dbt after a switch to a token.
    // Spark's schema is its database, so dbname and schema are both it.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = conn.authType || 'none';
      await put(authType === 'token' ? '' : conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'ldap' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(authType === 'token' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.schema, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const SparkForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'spark' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [schemas, setSchemas] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Spark did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };

      const transport = form.transport === 'http' ? 'http' : 'binary';
      const authOptions = AUTH_OPTIONS.filter((option) => option.transports.includes(transport));
      const authType = authOptions.some((option) => option.value === form.authType) ? form.authType : 'none';
      const authFields = authFieldsOf(authType);

      const toSave = () => ({
        ...form,
        type: 'spark',
        transport,
        authType,
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        httpPath: String(form.httpPath || '').trim().replace(/^\/+/, '') || DEFAULT_HTTP_PATH,
        username: authType === 'token' ? '' : String(form.username || '').trim(),
        schema: String(form.schema || '').trim() || 'default',
        catalog: String(form.catalog || '').trim(),
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
        // Only the secrets of the chosen sign-in are kept.
        ...(authType === 'ldap' ? {} : { password: '' }),
        ...(authType === 'token' ? {} : { token: '' }),
      });

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the server's schemas.
      const listSchemas = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('spark:list-schemas', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setSchemas(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const checkbox = (name, label) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });

      const reachable =
        Boolean(String(form.host || '').trim()) &&
        authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Spark Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          renderField({
            name: 'host',
            label: 'Host',
            required: true,
            helperText: 'The Spark Thrift Server (or Kyuubi) host, without http://',
          }),
          renderField({ name: 'port', label: 'Port', helperText: '10000 for the binary transport; often 10001 for HTTP' }),
          h(
            Mui.TextField,
            { key: 'transport', select: true, label: 'Transport', value: transport, onChange: set('transport'), size: 'small' },
            ...TRANSPORT_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          transport === 'http' &&
            renderField({
              name: 'httpPath',
              label: 'HTTP path',
              helperText: 'cliservice by default (hive.server2.thrift.http.path)',
            }),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...authOptions.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(
            Mui.Box,
            { key: 'schema-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.Autocomplete, {
              freeSolo: true,
              options: schemas,
              inputValue: form.schema == null ? '' : String(form.schema),
              onInputChange: (_event, value) => change('schema', value || ''),
              sx: { flex: 1 },
              renderInput: (params) =>
                h(Mui.TextField, {
                  ...params,
                  label: 'Schema',
                  size: 'small',
                  required: true,
                  helperText: 'The default schema (database); dbt builds models here',
                }),
            }),
            h(
              Mui.Button,
              {
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listSchemas,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          checkbox('ssl', 'Use TLS'),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced ? ADVANCED_FIELDS.map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            transport === 'http'
              ? 'Studio connects on its own. dbt-spark reaches HTTP endpoints only on Databricks (a token and a sql/protocolv1/o/<org>/<cluster> path).'
              : 'Studio connects on its own. dbt needs the dbt-spark adapter (Settings > dbt Core) and its PyHive extra in the same Python environment: pip install "dbt-spark[PyHive]".',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#E25A1C',
            Form: SparkForm,
            listDetails: (conn) => {
              const catalog = conn.catalog ? `${conn.catalog}.` : '';
              const path = conn.transport === 'http' ? ` (http)` : '';
              return `${conn.host}:${conn.port || DEFAULT_PORT}/${catalog}${conn.schema || 'default'}${path}`;
            },
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name, password and token come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) =>
              field === 'dbname' || field === 'schema' ? String(conn.schema || 'default') : '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection },
    };
  },
);
