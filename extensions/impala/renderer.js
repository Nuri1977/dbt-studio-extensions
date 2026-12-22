// UI half of the Apache Impala extension: the tile, form and icon of an
// Impala (impalad) connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.impala',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'impala',
      displayName: 'Apache Impala',
      aliases: ['impalad'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'hive',
    };

    // Apache Impala's logo (the impala's head), from apache.org/logos
    // (res/impala/impala.png; Apache-2.0), at 256 px.
    const icon = 'data:image/png;base64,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';

    const DEFAULT_PORT = 21050;
    const DEFAULT_HTTP_PATH = 'cliservice';

    const TRANSPORT_OPTIONS = [
      { value: 'binary', label: 'Binary (Thrift over TCP)' },
      { value: 'http', label: 'HTTP (Thrift over HTTP)' },
    ];

    const AUTH_OPTIONS = [
      { value: 'nosasl', label: 'No sign-in', transports: ['binary', 'http'] },
      { value: 'ldap', label: 'User name and password (LDAP)', transports: ['binary', 'http'] },
      { value: 'jwt', label: 'JSON Web Token (JWT)', transports: ['http'] },
    ];

    const authFieldsOf = (authType) => {
      switch (authType) {
        case 'ldap':
          return [
            { name: 'username', label: 'User', required: true },
            { name: 'password', label: 'Password', type: 'password', required: true },
          ];
        case 'jwt':
          return [{ name: 'token', label: 'JSON Web Token', type: 'password', required: true }];
        default:
          return [{ name: 'username', label: 'User', helperText: 'Optional: the user the queries run as (impala by default)' }];
      }
    };

    const ADVANCED_FIELDS = [
      {
        name: 'schemaFilter',
        label: 'Schemas shown in the Data tree',
        helperText: 'Optional: names separated by commas. Empty shows every schema.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'impala',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      transport: 'binary',
      httpPath: DEFAULT_HTTP_PATH,
      authType: 'nosasl',
      username: '',
      password: '',
      token: '',
      ssl: false,
      trustServerCertificate: false,
      schema: 'default',
      schemaFilter: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-token-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. Secrets of other sign-ins are removed,
    // so an old password is not handed to dbt after a switch to a token.
    // Impala's schema is its database, so dbname and schema are both it.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = conn.authType || 'nosasl';
      await put(authType === 'jwt' ? '' : conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'ldap' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(authType === 'jwt' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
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
    const ImpalaForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'impala' ? saved : {}),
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
              : { severity: 'error', text: 'Impala did not answer SELECT 1.' },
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
      const authType = authOptions.some((option) => option.value === form.authType) ? form.authType : 'nosasl';
      const authFields = authFieldsOf(authType);

      const toSave = () => ({
        ...form,
        type: 'impala',
        transport,
        authType,
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        httpPath: String(form.httpPath || '').trim().replace(/^\/+/, '') || DEFAULT_HTTP_PATH,
        username: authType === 'jwt' ? '' : String(form.username || '').trim(),
        schema: String(form.schema || '').trim() || 'default',
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
        // Only the secrets of the chosen sign-in are kept.
        ...(authType === 'ldap' ? {} : { password: '' }),
        ...(authType === 'jwt' ? {} : { token: '' }),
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
          const answer = await ipc.invoke('impala:list-schemas', toSave());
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
          title: 'Apache Impala Connection',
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
            helperText: 'The impalad (coordinator) host, without http://',
          }),
          renderField({ name: 'port', label: 'Port', helperText: '21050 for the binary transport (hs2_port); 28000 for HTTP (hs2_http_port)' }),
          h(
            Mui.TextField,
            { key: 'transport', select: true, label: 'Transport', value: transport, onChange: set('transport'), size: 'small' },
            ...TRANSPORT_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          transport === 'http' &&
            renderField({
              name: 'httpPath',
              label: 'HTTP path',
              helperText: 'cliservice by default; a Knox or other proxy may need its own path',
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
            authType === 'nosasl' && transport === 'http'
              ? 'Studio connects on its own. With No sign-in, dbt-impala always uses the binary port (21050): for dbt over HTTP, use LDAP or JWT.'
              : 'Studio connects on its own. dbt needs the dbt-impala adapter (Settings > dbt Core) in the same Python environment: pip install dbt-impala.',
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
            accentColor: '#2C6A9C',
            Form: ImpalaForm,
            listDetails: (conn) => {
              const path = conn.transport === 'http' ? ` (http)` : '';
              return `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.schema || 'default'}${path}`;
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
