// UI half of the Trino extension: the tile, form and icon of a Trino,
// Starburst or Presto connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.trino',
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

    // A plain database icon with the label under it (not a vendor logo).
    const icon = `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
        '<g fill="none" stroke="#DD00A1" stroke-width="3">' +
        '<ellipse cx="24" cy="9" rx="15" ry="5"/>' +
        '<path d="M9 9v18c0 2.8 6.7 5 15 5s15-2.2 15-5V9"/>' +
        '<path d="M9 18c0 2.8 6.7 5 15 5s15-2.2 15-5"/></g>' +
        '<text x="24" y="45" text-anchor="middle" font-family="Arial,sans-serif" ' +
        'font-size="11" font-weight="700" fill="#DD00A1">TRINO</text></svg>',
    )}`;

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
