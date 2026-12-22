// UI half of the Trino extension: the tile, form and icon of a Trino,
// Starburst or Presto connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.trino',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'trino',
      displayName: 'Trino',
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'trino',
    };

    // Trino's logo (the bunny), from the Trino project's own logo set (github.com/trinodb/presentations, assets/logos/icon/trino-icon.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0Mi44OCA2My4xOSI+PGRlZnM+PHN0eWxlPi5jbHMtMXtmaWxsOiNjZGNjY2M7fS5jbHMtMntmaWxsOiNmZmY7fS5jbHMtM3tmaWxsOiNkZDAwYTE7fS5jbHMtNHtmaWxsOiNmOWQ4ZDI7fS5jbHMtNXtmaWxsOiMxMDExMGU7fS5jbHMtNntmaWxsOiNlNWU1ZTU7fS5jbHMtN3tmaWxsOiM4YWNjY2U7b3BhY2l0eTowLjI7fS5jbHMtOHtmaWxsOiM1MTUxNTE7fTwvc3R5bGU+PC9kZWZzPjxnIGlkPSJMYXllcl8yIiBkYXRhLW5hbWU9IkxheWVyIDIiPjxnIGlkPSJMYXllcl8zIiBkYXRhLW5hbWU9IkxheWVyIDMiPjxwYXRoIGNsYXNzPSJjbHMtMSIgZD0iTTM5LjA5LDMwLjY3YTMsMywwLDAsMC02LDBBMi43NiwyLjc2LDAsMCwwLDM1LDMzLjIydjQuNTdhMTUuMjcsMTUuMjcsMCwwLDAtNi45MS03Ljg1Yy40Ni0xLC45My0xLjg2LDEuMzgtMi42NWE2NS44Myw2NS44MywwLDAsMSw1LjY3LTcuMjRjMS4xMy0xLjM0LDIuMi0yLjYsMy4wNy0zLjcsMi40NC0zLjA2LDUuMTItNy41OCw0LjYyLTEwLjI2YTIuNTYsMi41NiwwLDAsMC0xLjI1LTEuODFjLTMuMzktMi04LDQuNS0xMi41MywxMC43Ny0zLDQuMTQtNC41NSwxMC01LjI2LDEzLjI5YTE5Ljg2LDE5Ljg2LDAsMCwwLTQuMjMtLjQ2LDE4LjYzLDE4LjYzLDAsMCwwLTYuMDgsMSw4NS4xNCw4NS4xNCwwLDAsMSwuMzMtMTFjMS05LjUxLjU2LTE1LjA5LTEuMjktMTdBMi40MywyLjQzLDAsMCwwLDEwLjU2LDBDNS4xLjI3LDUuNzIsMTYuNTgsNS44MSwxOC40NGMuMjIsNC40NiwyLDkuODgsMy4wOCwxMi44OGExNS40NCwxNS40NCwwLDAsMC01LjI1LDcuODFIMy4yNWEzLjExLDMuMTEsMCwwLDAtMy4yNSwzdjUuMTdhMy4xMiwzLjEyLDAsMCwwLDMuMjUsM2guNjZBMTMuMzQsMTMuMzQsMCwwLDAsNy4yLDU0LjkzbC0xLC44OGExLjE3LDEuMTcsMCwwLDAtLjEzLDEuNjRjMywzLjY1LDcuOTEsNS43NCwxMy40Miw1Ljc0czEwLjQ0LTIuMDksMTMuNDItNS43NGExLjE3LDEuMTcsMCwwLDAtLjEzLTEuNjRsLTEtLjg4YTEzLjU2LDEzLjU2LDAsMCwwLDMuMjktNC43MWguNzVhMy4xMiwzLjEyLDAsMCwwLDMuMjUtM1Y0Mi4wOWEyLjk0LDIuOTQsMCwwLDAtMS45MS0yLjY4VjMzLjIyQTIuNzUsMi43NSwwLDAsMCwzOS4wOSwzMC42N1oiLz48cGF0aCBjbGFzcz0iY2xzLTIiIGQ9Ik0xNC42Miw1NS43NGMuOTItLjYxLTEuNS0uMzgtMS43LS43OWExNi40OSwxNi40OSwwLDAsMS0yLjg2LS41MWMtMS43LS40NS01Ljc4LTMuMTktNi4yMi01LjgyUzMuODQsNDEsNS42OCwzOGExNy4yMSwxNy4yMSwwLDAsMSw0LjM4LTQuN3MtMy41Ny04LjQ5LTMuODctMTQuOVM2LjM5LjU4LDEwLjU3LjM4czMuNTcsMTAuNDgsMi44NiwxNy40M2E5MC41OSw5MC41OSwwLDAsMC0uMiwxMy44OCwxOS43MywxOS43MywwLDAsMSw1LjUtLjkyLDIxLjEyLDIxLjEyLDAsMCwxLDQuOS40NnMxLjMzLTkuODQsNS43MS0xNiw5LTEyLjQ1LDEyLTEwLjY2LS44Miw4LjE4LTMuNDcsMTEuNTEtNy4yNCw4LjMzLTguNzcsMTFhNDYuNTksNDYuNTksMCwwLDAtMi42NSw1LjUxLDE0LjkzLDE0LjkzLDAsMCwxLDYuMzksNi4zMkMzNSw0My4yMiwzNS4xNiw0OC41MiwzNCw1MC43N2E4LjA4LDguMDgsMCwwLDEtNS42MSw0Yy0xLjMzLjA2LTYuOTIsMS40NS02LjkyLDEuNDVaIi8+PHBhdGggY2xhc3M9ImNscy0zIiBkPSJNMjQuNDEsMzEuMzJzMy4zNC04LjcxLDYuMzMtMTMuNiw3LTguNTksOC4yNi03Ljg0LTIuNTcsNS4zMi01LjkzLDkuODFhMTEzLjQ0LDExMy40NCwwLDAsMC03LjQzLDEyLjM4WiIvPjxwYXRoIGNsYXNzPSJjbHMtMyIgZD0iTTExLDMyLjgxbDEtLjc0cy0uMTQtOC43MSwwLTE0LC40MS0xMS45LTEuMzYtMTEuODQtMyw1LjE3LTIuMzEsMTIuMzhBODcuNDcsODcuNDcsMCwwLDAsMTEsMzIuODFaIi8+PGNpcmNsZSBjbGFzcz0iY2xzLTQiIGN4PSI4LjAyIiBjeT0iNDkuNTQiIHI9IjEuOTQiLz48Y2lyY2xlIGNsYXNzPSJjbHMtNCIgY3g9IjMwLjk1IiBjeT0iNDkuNTQiIHI9IjEuOTQiLz48cGF0aCBjbGFzcz0iY2xzLTUiIGQ9Ik0yMi43LDQ5LjM4YS4xOC4xOCwwLDAsMC0uMjUuMDdzLS41OCwxLTEuNDIsMS4wNmEyLjA5LDIuMDksMCwwLDEtMS41LS43VjQ4LjMzYy41NC0uMywxLjQxLTEuMiwxLjQxLTEuNTFhMS40MSwxLjQxLDAsMCwwLTEuNDktMS4wOWMtMSwwLTEuNy42NS0xLjcsMS4xOXMxLjEsMS4yNCwxLjQxLDEuNDR2MS40NmExLjgyLDEuODIsMCwwLDEtMS4zMS42OWMtLjc5LDAtMS4zOS0xLjA4LTEuNC0xLjA5YS4xOS4xOSwwLDAsMC0uMjUtLjA4LjIuMiwwLDAsMC0uMDguMjZzLjcxLDEuMjksMS43MywxLjI5YTIuMTIsMi4xMiwwLDAsMCwxLjUxLS43MywyLjM3LDIuMzcsMCwwLDAsMS41OC43M2guMTJhMi40OSwyLjQ5LDAsMCwwLDEuNzEtMS4yNkEuMTguMTgsMCwwLDAsMjIuNyw0OS4zOFoiLz48cGF0aCBjbGFzcz0iY2xzLTYiIGQ9Ik0xMC4wNiwzMy4zMnMtMi43Ny03LTMuMy0xMC42Ni0xLTkuNzctLjMtMTMuODRBNTAsNTAsMCwwLDEsNy42OCwzLjI2UzYuMzksMTIuNzUsNi44NywxNi45LDEwLjA2LDMzLjMyLDEwLjA2LDMzLjMyWiIvPjxwYXRoIGNsYXNzPSJjbHMtNiIgZD0iTTIzLjYzLDMxLjIzczItMTAuNTksNC45MS0xNC43NVMzNS4wNiw3LjI3LDM2Ljg5LDZsMS44My0xLjI4cy03LjM0LDcuNy0xMC4xOCwxNFMyMy42MywzMS4yMywyMy42MywzMS4yM1oiLz48cGF0aCBjbGFzcz0iY2xzLTUiIGQ9Ik0xMiw0My4yM2ExLjUyLDEuNTIsMCwxLDAsMS41MSwxLjUyQTEuNTIsMS41MiwwLDAsMCwxMiw0My4yM1ptLjQzLDEuNDFhLjQxLjQxLDAsMCwxLS40MS0uNDEuNDEuNDEsMCwwLDEsLjgyLDBBLjQxLjQxLDAsMCwxLDEyLjQxLDQ0LjY0WiIvPjxwYXRoIGNsYXNzPSJjbHMtNSIgZD0iTTI2LjkyLDQzLjIzYTEuNTIsMS41MiwwLDEsMCwxLjUyLDEuNTJBMS41MiwxLjUyLDAsMCwwLDI2LjkyLDQzLjIzWm0uNDMsMS40MWEuNDIuNDIsMCwwLDEtLjQxLS40MS40Mi40MiwwLDAsMSwuODMsMEEuNDIuNDIsMCwwLDEsMjcuMzUsNDQuNjRaIi8+PGVsbGlwc2UgY2xhc3M9ImNscy03IiBjeD0iMTkuNzMiIGN5PSI0NS4zMiIgcng9IjE0LjEiIHJ5PSIxMC4xNiIvPjxwYXRoIGNsYXNzPSJjbHMtMiIgZD0iTTM2LjgsMzkuNjdWMzNhMi40NSwyLjQ1LDAsMCwwLDEuOTItMi4yOCwyLjY1LDIuNjUsMCwwLDAtNS4yNywwQTIuNDQsMi40NCwwLDAsMCwzNS4zNiwzM1YzOS41aC0uMTljLTItNi45NC03LjkxLTExLjI1LTE1LjYyLTExLjI1UzUuODksMzIuNTIsMy45MiwzOS41SDMuMjVBMi43NSwyLjc1LDAsMCwwLC4zNyw0Mi4wOXY1LjE3YTIuNzUsMi43NSwwLDAsMCwyLjg4LDIuNThoLjkxYTEzLjExLDEzLjExLDAsMCwwLDMuNiw1LjA5bC0xLjMsMS4xNmEuNzkuNzksMCwwLDAtLjA5LDEuMTJjMi45MiwzLjUzLDcuNzEsNS42LDEzLjEzLDUuNnMxMC4yMS0yLDEzLjEzLTUuNmEuNzkuNzksMCwwLDAtLjA5LTEuMTJsLTEuMy0xLjE2YTEzLjM0LDEzLjM0LDAsMCwwLDMuNi01LjA5aDFhMi43NSwyLjc1LDAsMCwwLDIuODgtMi41OFY0Mi4wOUEyLjYyLDIuNjIsMCwwLDAsMzYuOCwzOS42N1pNMTkuNTUsMzUuNjJjNy4xNCwwLDEyLjk0LDQuNywxMi45NCwxMC40NywwLDYuMjUtNi41Miw5LTEyLjk0LDlzLTEyLjk0LTIuOC0xMi45NC05QzYuNjEsNDAuMzIsMTIuNDEsMzUuNjIsMTkuNTUsMzUuNjJaIi8+PHBhdGggY2xhc3M9ImNscy04IiBkPSJNMzcuMjgsNDUuNTNIMzUuMzZjMC0uMywwLS42LDAtLjk0YTE5LjM1LDE5LjM1LDAsMCwwLS4zOC0zLjhoLjgxYTEuMzUsMS4zNSwwLDAsMSwxLjQ0LDEuM1oiLz48cGF0aCBjbGFzcz0iY2xzLTgiIGQ9Ik0zNS44NCw0OC41NWgtMWExNi42OSwxNi42OSwwLDAsMCwuNDMtMi4xNWgydi44NkExLjM0LDEuMzQsMCwwLDEsMzUuODQsNDguNTVaIi8+PHBhdGggY2xhc3M9ImNscy04IiBkPSJNMTkuNTUsNjEuNDhjLTQuOCwwLTkuMDYtMS43My0xMS43NS00Ljc5bDEuMzUtMS4yYTE3Ljg2LDE3Ljg2LDAsMCwwLDEwLjQsMywxNy44OSwxNy44OSwwLDAsMCwxMC40LTNsMS4zNCwxLjJDMjguNjEsNTkuNzUsMjQuMzQsNjEuNDgsMTkuNTUsNjEuNDhaIi8+PHBhdGggY2xhc3M9ImNscy04IiBkPSJNMy4yNSw0MC43OWguODZhMTkuNjYsMTkuNjYsMCwwLDAtLjM4LDMuOCw2LjE4LDYuMTgsMCwwLDAsMCwuOTRIMS44NlY0Mi4wOUExLjI4LDEuMjgsMCwwLDEsMy4yNSw0MC43OVoiLz48cGF0aCBkPSJNMTkuNTUsMzQuNzZhMTcuNCwxNy40LDAsMCwwLTQuOC42OVYzMC4yNGExNy4xNCwxNy4xNCwwLDAsMSw0LjgtLjY1LDE3LjEyLDE3LjEyLDAsMCwxLDQuNzkuNjV2NS4yNUExNiwxNiwwLDAsMCwxOS41NSwzNC43NloiLz48cGF0aCBjbGFzcz0iY2xzLTgiIGQ9Ik0xMy44LDMwLjU0VjM1LjhDOSwzNy41Niw1LjY1LDQxLjUzLDUuNjUsNDYuMDksNS42NSw1MiwxMS4yNiw1NiwxOS41NSw1NnMxMy45LTQsMTMuOS05LjkxYzAtNC41Ni0zLjM2LTguNTMtOC4xNS0xMC4yOVYzMC41NGM1LjYxLDIsOS4xMSw3LjE5LDkuMTEsMTQuMDksMCw3Ljc2LTUuOTUsMTMtMTQuODYsMTNzLTE0Ljg2LTUuMjEtMTQuODYtMTNDNC42OSwzNy43Myw4LjE5LDMyLjU2LDEzLjgsMzAuNTRaIi8+PHBhdGggY2xhc3M9ImNscy04IiBkPSJNMS44MSw0Ni40aDJhMTUuMTUsMTUuMTUsMCwwLDAsLjQzLDIuMTVoLTFhMS4zNSwxLjM1LDAsMCwxLTEuNDQtMS4yOVoiLz48ZWxsaXBzZSBjbGFzcz0iY2xzLTgiIGN4PSIzNi4wOCIgY3k9IjMwLjY3IiByeD0iMS4yIiByeT0iMS4wOCIvPjwvZz48L2c+PC9zdmc+';

    // Each server, with what picking it fills in.
    const SERVER_OPTIONS = [
      { value: 'trino', label: 'Trino', defaults: {} },
      { value: 'starburst-enterprise', label: 'Starburst Enterprise', defaults: {} },
      { value: 'starburst-galaxy', label: 'Starburst Galaxy', defaults: { https: true, port: 443, authType: 'password' } },
      { value: 'presto', label: 'Presto', defaults: { authType: 'none' } },
    ];

    const AUTH_OPTIONS = [
      { value: 'none', label: 'User name only (no password)' },
      { value: 'password', label: 'User name and password' },
      { value: 'jwt', label: 'JSON Web Token (JWT)' },
      { value: 'oauth', label: 'OAuth 2.0 in the browser', trinoOnly: true },
    ];

    const USER_HELP = {
      'starburst-galaxy': 'Your Galaxy login with the role after a slash: you@company.com/accountadmin',
    };

    const authFieldsOf = (authType, server) => {
      const userHelp = USER_HELP[server];
      switch (authType) {
        case 'password':
          return [
            { name: 'username', label: 'Username', required: true, helperText: userHelp },
            { name: 'password', label: 'Password', type: 'password' },
          ];
        case 'jwt':
          return [
            { name: 'token', label: 'Token (JWT)', type: 'password', required: true },
            { name: 'username', label: 'Username', helperText: 'Optional: the session user, if not the one in the token' },
          ];
        case 'oauth':
          return [
            {
              name: 'username',
              label: 'Username',
              helperText: 'Optional. Studio opens the sign-in page in your browser when it first connects.',
            },
          ];
        default:
          return [{ name: 'username', label: 'Username', required: true, helperText: userHelp }];
      }
    };

    const SERVER_FIELDS = [
      {
        name: 'host',
        label: 'Host',
        required: true,
        helperText: 'Without https://. Galaxy: account-cluster.trino.galaxy.starburst.io',
      },
      { name: 'port', label: 'Port', helperText: '8080, or 443 with HTTPS' },
    ];

    const ADVANCED_FIELDS = [
      { name: 'role', label: 'Role', helperText: 'Optional: the system role to use (Starburst built-in access control)' },
      {
        name: 'sessionProperties',
        label: 'Session properties',
        helperText: 'Optional: name=value, separated by commas (query_max_run_time=1h)',
      },
      {
        name: 'schemaFilter',
        label: 'Schemas shown in the Data tree',
        helperText: 'Optional: names separated by commas. Empty shows every schema of the catalog.',
      },
      {
        name: 'caCertPath',
        label: 'CA certificate file (PEM)',
        helperText: 'Optional: for a server whose certificate is signed by your own authority',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'trino',
      name: name || '',
      server: 'trino',
      host: 'localhost',
      port: 8080,
      https: false,
      catalog: '',
      schema: '',
      authType: 'none',
      username: '',
      password: '',
      token: '',
      role: '',
      sessionProperties: '',
      schemaFilter: '',
      verifyTls: true,
      caCertPath: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-token-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. Secrets of other sign-ins are removed,
    // so an old password is not handed to dbt after a switch to a token.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      const authType = conn.authType || 'none';
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(
        authType === 'password' ? conn.password : '',
        secure.setDatabasePassword,
        secure.deleteDatabasePassword,
      );
      await put(authType === 'jwt' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.catalog, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for catalogs and
    // schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const TrinoForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'trino' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [catalogs, setCatalogs] = React.useState([]);
      const [schemas, setSchemas] = React.useState([]);
      const [listing, setListing] = React.useState(null);

      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const [isStoring, setIsStoring] = React.useState(false);
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) =>
          setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'The server did not answer SELECT 1.' },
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

      const server = SERVER_OPTIONS.some((option) => option.value === form.server) ? form.server : 'trino';
      const isPresto = server === 'presto';
      const authOptions = AUTH_OPTIONS.filter((option) => !(option.trinoOnly && isPresto));
      const authType = authOptions.some((option) => option.value === form.authType) ? form.authType : 'none';
      const authFields = authFieldsOf(authType, server);
      const httpsOn = form.https === true || server === 'starburst-galaxy';

      const pickServer = (event) => {
        const option = SERVER_OPTIONS.find((candidate) => candidate.value === event.target.value) || SERVER_OPTIONS[0];
        setStatus(null);
        setForm((previous) => ({ ...previous, server: option.value, ...option.defaults }));
      };

      const toSave = () => ({
        ...form,
        type: 'trino',
        server,
        authType,
        https: httpsOn,
        host: String(form.host || '').trim(),
        port: Number(form.port) || (httpsOn ? 443 : 8080),
        catalog: String(form.catalog || '').trim(),
        schema: String(form.schema || '').trim(),
        // Only the secrets of the chosen sign-in are kept.
        ...(authType === 'password' ? {} : { password: '' }),
        ...(authType === 'jwt' ? {} : { token: '' }),
      });

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({
            severity: 'error',
            text: `Could not store the login for dbt: ${(error && error.message) || error}`,
          });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the server for its catalogs or the schemas of the catalog.
      const list = async (what) => {
        if (!ipc) return;
        setListing(what);
        setStatus(null);
        try {
          const answer =
            what === 'catalogs'
              ? await ipc.invoke('trino:list-catalogs', toSave())
              : await ipc.invoke('trino:list-schemas', toSave(), String(form.catalog || '').trim());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list ${what}: ${(answer && answer.error) || 'no answer'}` });
          } else if (what === 'catalogs') {
            setCatalogs(answer.items);
          } else {
            setSchemas(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list ${what}: ${(error && error.message) || error}` });
        } finally {
          setListing(null);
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

      const checkbox = (name, label, extra) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), ...extra }),
        });

      // A text field that also offers what the server listed.
      const picker = (name, label, options, what, helperText, required) =>
        h(
          Mui.Box,
          { key: name, sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
          h(Mui.Autocomplete, {
            freeSolo: true,
            options,
            inputValue: form[name] == null ? '' : String(form[name]),
            onInputChange: (_event, value) => change(name, value || ''),
            sx: { flex: 1 },
            renderInput: (params) => h(Mui.TextField, { ...params, label, size: 'small', required, helperText }),
          }),
          h(
            Mui.Button,
            {
              type: 'button',
              size: 'small',
              onClick: () => list(what),
              disabled: !ipc || Boolean(listing) || !String(form.host || '').trim() || (what === 'schemas' && !String(form.catalog || '').trim()),
              sx: { mt: 0.5, whiteSpace: 'nowrap' },
            },
            listing === what ? 'Listing...' : `List ${what}`,
          ),
        );

      const required =
        [...SERVER_FIELDS, ...authFields].every((spec) => !spec.required || String(form[spec.name] || '').trim()) &&
        String(form.catalog || '').trim() &&
        String(form.schema || '').trim();

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Trino Connection',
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
          h(
            Mui.TextField,
            { key: 'server', select: true, label: 'Server', value: server, onChange: pickServer, size: 'small' },
            ...SERVER_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...SERVER_FIELDS.map(renderField),
          checkbox(
            'https',
            'Use HTTPS',
            server === 'starburst-galaxy' ? { checked: true, disabled: true } : {},
          ),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...authOptions.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          picker('catalog', 'Catalog', catalogs, 'catalogs', 'The default catalog; its tables are shown in the Data tree', true),
          picker('schema', 'Schema', schemas, 'schemas', 'The default schema; dbt builds models here', true),
          httpsOn && checkbox('verifyTls', 'Verify the server certificate'),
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
            isPresto
              ? 'Studio connects on its own. dbt projects cannot use Presto: its dbt adapter is archived.'
              : 'Studio connects on its own. dbt needs the dbt-trino adapter (Settings > dbt Core) on the Python engine.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !required,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#DD00A1',
            Form: TrinoForm,
            listDetails: (conn) =>
              `${conn.host}:${conn.port || (conn.https ? 443 : 8080)}${conn.catalog ? `/${conn.catalog}` : ''}${
                conn.schema ? `/${conn.schema}` : ''
              }`,
            // Set as db-<field>-<connection name> before dbt and Rosetta run
            // (the user name, password and token come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) =>
              field === 'dbname' ? conn.catalog || '' : conn[field] == null ? '' : String(conn[field]),
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin },
    };
  },
);
