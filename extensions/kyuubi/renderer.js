// UI half of the Apache Kyuubi extension: the tile, form and icon of a
// Kyuubi connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.kyuubi',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'kyuubi',
      displayName: 'Apache Kyuubi',
      aliases: ['apache-kyuubi', 'kyuubi-spark'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'spark',
    };

    // A plain tile with the letters KY (assets/logo.svg), not the project's
    // logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFwYWNoZSBLeXV1Ymk8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiNCNDUzMDkiLz48cGF0aCBkPSJNNiA0LjVsMi42IDMuMk0xOCA0LjVsLTIuNiAzLjIiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxjaXJjbGUgY3g9IjEyIiBjeT0iOS40IiByPSIyLjYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiLz48dGV4dCB4PSIxMiIgeT0iMjAuNiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNyIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+S1k8L3RleHQ+PC9zdmc+Cg==';

    const DEFAULT_PORT = 10009;
    const DEFAULT_HTTP_PATH = 'cliservice';

    const TRANSPORT_OPTIONS = [
      { value: 'binary', label: 'Binary (Thrift over TCP)' },
      { value: 'http', label: 'HTTP (Thrift over HTTP)' },
    ];

    const AUTH_OPTIONS = [
      { value: 'none', label: 'User name only (NONE)', transports: ['binary', 'http'] },
      { value: 'ldap', label: 'User name and password (LDAP, JDBC, CUSTOM)', transports: ['binary', 'http'] },
      { value: 'nosasl', label: 'No SASL (NOSASL)', transports: ['binary'] },
    ];

    const authFieldsOf = (authType) => {
      switch (authType) {
        case 'ldap':
          return [
            { name: 'username', label: 'User', required: true },
            { name: 'password', label: 'Password', type: 'password', required: true },
          ];
        case 'nosasl':
          return [{ name: 'username', label: 'User', helperText: 'Optional: the session user (dbt needs one)' }];
        default:
          return [
            {
              name: 'username',
              label: 'User',
              required: true,
              helperText: 'Any name on a server without authentication (the default); it picks the engine with the USER share level',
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
      {
        name: 'sessionConf',
        label: 'Engine settings',
        multiline: true,
        helperText:
          'Optional: key=value, one a line, sent when the session opens, e.g. kyuubi.engine.share.level=USER or spark.executor.memory=2g. dbt gets them as server_side_parameters.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'kyuubi',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      transport: 'binary',
      httpPath: DEFAULT_HTTP_PATH,
      authType: 'none',
      username: '',
      password: '',
      ssl: false,
      trustServerCertificate: false,
      catalog: '',
      schema: 'default',
      schemaFilter: '',
      sessionConf: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. Secrets of other sign-ins are removed,
    // so an old password is not handed to dbt after a switch of sign-in.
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
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'ldap' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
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
    const KyuubiForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'kyuubi' ? saved : {}),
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
        onSuccess: async (ok) => {
          if (ok !== true) {
            setStatus({ severity: 'error', text: 'Kyuubi did not answer SELECT 1.' });
            return;
          }
          setStatus({ severity: 'success', text: 'Connected.' });
          // The engine behind Kyuubi, when the main half can tell it.
          if (!ipc) return;
          try {
            const answer = await ipc.invoke('kyuubi:server-info', toSave());
            if (answer && answer.ok && (answer.server || answer.engine)) {
              const engine = [answer.server, answer.version].filter(Boolean).join(' ') || answer.engine;
              setStatus({ severity: 'success', text: `Connected. Engine: ${engine}.` });
            }
          } catch {
            // The test itself passed.
          }
        },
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
        type: 'kyuubi',
        transport,
        authType,
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        httpPath: String(form.httpPath || '').trim().replace(/^\/+/, '') || DEFAULT_HTTP_PATH,
        username: String(form.username || '').trim(),
        schema: String(form.schema || '').trim() || 'default',
        catalog: String(form.catalog || '').trim(),
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
        sessionConf: String(form.sessionConf || '').trim(),
        // Only the secrets of the chosen sign-in are kept.
        ...(authType === 'ldap' ? {} : { password: '' }),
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
          const answer = await ipc.invoke('kyuubi:list-schemas', toSave());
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
          ...(spec.multiline ? { multiline: true, minRows: 2 } : {}),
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
          title: 'Apache Kyuubi Connection',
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
            helperText: 'The Kyuubi server, without http://',
          }),
          renderField({ name: 'port', label: 'Port', helperText: '10009 for the binary transport, 10010 for HTTP' }),
          h(
            Mui.TextField,
            { key: 'transport', select: true, label: 'Transport', value: transport, onChange: set('transport'), size: 'small' },
            ...TRANSPORT_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          transport === 'http' &&
            renderField({
              name: 'httpPath',
              label: 'HTTP path',
              helperText: 'cliservice by default (kyuubi.frontend.thrift.http.path)',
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
              ? 'Studio connects on its own and runs Spark SQL. dbt-spark reaches Kyuubi only on the binary transport: for dbt, use the binary port (10009).'
              : 'Studio connects on its own and runs Spark SQL. dbt needs the dbt-spark adapter (Settings > dbt Core) and its PyHive extra in the same Python environment: pip install "dbt-spark[PyHive]".',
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
            accentColor: '#B45309',
            Form: KyuubiForm,
            listDetails: (conn) => {
              const catalog = conn.catalog ? `${conn.catalog}.` : '';
              const path = conn.transport === 'http' ? ` (http)` : '';
              return `${conn.host}:${conn.port || DEFAULT_PORT}/${catalog}${conn.schema || 'default'}${path}`;
            },
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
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
      internals: { storeLogin, emptyConnection, AUTH_OPTIONS },
    };
  },
);
