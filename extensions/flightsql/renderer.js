// UI half of the Arrow Flight SQL extension: the tile, form and icon of a
// connection to a Flight SQL server (GizmoSQL and others). A plain script in
// AMD shape, written without a build step so the extension installs as it
// is.

window.rosettaStudio.define(
  'rosetta-studio.flightsql',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'flightsql',
      displayName: 'Arrow Flight SQL',
      aliases: ['flight sql', 'arrow flight', 'flightsql', 'gizmosql', 'arrow-flight-sql'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 31337;
    const CATALOG_CHANNEL = 'flightsql:list-catalogs';
    const SCHEMA_CHANNEL = 'flightsql:list-schemas';

    // A plain mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+QXJyb3cgRmxpZ2h0IFNRTCAoZXh0ZW5zaW9uIG1hcmspPC90aXRsZT48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMUY1RjhCIi8+PHBhdGggZD0iTTMwIDc0IEw4MCAyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjkiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik01NCAyMiBMODIgMjIgTDgyIDUwIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iOSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHRleHQgeD0iNjQiIHk9IjEwOCIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMzAiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPlNRTDwvdGV4dD48L3N2Zz4K';

    const AUTH_OPTIONS = [
      { value: 'password', label: 'User name and password' },
      { value: 'token', label: 'Bearer token' },
      { value: 'none', label: 'No sign-in' },
    ];

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The Flight SQL server, without grpc://. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'The gRPC port: 31337 for GizmoSQL' },
    ];

    const authFieldsOf = (authType) => {
      switch (authType) {
        case 'password':
          return [
            { name: 'username', label: 'User', required: true, helperText: 'Exchanged with the password for a session token' },
            { name: 'password', label: 'Password', type: 'password' },
          ];
        case 'token':
          return [
            {
              name: 'token',
              label: 'Token',
              type: 'password',
              required: true,
              helperText: 'Sent as "authorization: Bearer <token>" (a JWT or a personal access token)',
            },
          ];
        default:
          return [];
      }
    };

    const ADVANCED_FIELDS = [
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: a statement that runs longer is cancelled. Empty or 0: none',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'flightsql',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      tls: false,
      skipVerify: false,
      caFile: '',
      authType: 'password',
      username: '',
      password: '',
      token: '',
      catalog: '',
      schema: '',
      queryTimeout: '',
    });

    // What is saved: trimmed text, numbers as numbers, defaults filled in,
    // only the secrets of the chosen sign-in.
    const normalize = (form) => {
      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : 'password';
      const tls = form.tls === true;
      const seconds = Number(form.queryTimeout);
      return {
        ...form,
        type: 'flightsql',
        host: String(form.host || '')
          .trim()
          .replace(/^(grpc(\+tls|\+tcp)?|grpcs|https?):\/\//i, ''),
        port: Number(form.port) || DEFAULT_PORT,
        tls,
        skipVerify: tls && form.skipVerify === true,
        caFile: tls ? String(form.caFile || '').trim() : '',
        authType,
        username: authType === 'password' ? String(form.username || '').trim() : '',
        password: authType === 'password' ? form.password || '' : '',
        token: authType === 'token' ? String(form.token || '').trim() : '',
        catalog: String(form.catalog || '').trim(),
        schema: String(form.schema || '').trim(),
        queryTimeout: Number.isInteger(seconds) && seconds > 0 ? seconds : '',
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>, db-token-<name>), where dbt reads it, the way
    // Studio's own forms do on save. Secrets of the other sign-ins are
    // removed, so an old password is not handed to dbt after a switch.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = conn.authType || 'password';
      await put(authType === 'password' ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'password' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(authType === 'token' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
    };

    // Set by activate: how the form asks the main half for catalogs and
    // schemas.
    let ipc = null;

    // A text field, or a picker once the server's names are listed.
    const picker = ({ name, label, value, choices, emptyLabel, onChange, helperText }) =>
      choices.length
        ? h(
            Mui.TextField,
            { key: name, select: true, label, value, onChange, size: 'small', sx: { flex: 1 }, helperText },
            h(Mui.MenuItem, { key: '', value: '' }, emptyLabel),
            ...(choices.includes(value) || !value ? choices : [value, ...choices]).map((item) =>
              h(Mui.MenuItem, { key: item, value: item }, item),
            ),
          )
        : h(Mui.TextField, { key: name, label, value, onChange, size: 'small', sx: { flex: 1 }, helperText });

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const FlightSqlForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'flightsql' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [catalogs, setCatalogs] = React.useState([]);
      const [schemas, setSchemas] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'The server did not answer SELECT 1.' }),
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

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : 'password';
      const authFields = authFieldsOf(authType);

      const toSave = () => normalize(form);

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
          setStatus({ severity: 'error', text: `Could not store the login: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the catalogs, and the schemas of the chosen
      // (or every) catalog.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const conn = toSave();
          const [catalogAnswer, schemaAnswer] = [
            await ipc.invoke(CATALOG_CHANNEL, conn),
            await ipc.invoke(SCHEMA_CHANNEL, conn, conn.catalog),
          ];
          const failed = [catalogAnswer, schemaAnswer].find((answer) => !answer || !answer.ok);
          if (failed) {
            setStatus({ severity: 'error', text: `Could not list catalogs and schemas: ${(failed && failed.error) || 'no answer'}` });
          } else {
            setCatalogs(catalogAnswer.items);
            setSchemas(schemaAnswer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list catalogs and schemas: ${(error && error.message) || error}` });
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

      const required = [...SERVER_FIELDS, ...authFields].every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Arrow Flight SQL Connection',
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
          ...SERVER_FIELDS.map(renderField),
          h(Mui.FormControlLabel, {
            key: 'tls',
            label: 'Use TLS (grpc+tls)',
            control: h(Mui.Checkbox, { checked: form.tls === true, onChange: set('tls'), size: 'small' }),
          }),
          ...(form.tls === true
            ? [
                h(Mui.FormControlLabel, {
                  key: 'skipVerify',
                  label: 'Skip certificate verification (self-signed test servers only)',
                  control: h(Mui.Checkbox, { checked: form.skipVerify === true, onChange: set('skipVerify'), size: 'small' }),
                }),
                renderField({
                  name: 'caFile',
                  label: 'CA certificate file',
                  helperText: 'Optional: a PEM file that signed the server\'s certificate. Empty: the system\'s trusted CAs',
                }),
              ]
            : []),
          h(
            Mui.TextField,
            {
              key: 'authType',
              select: true,
              label: 'Sign-in',
              value: authType,
              onChange: set('authType'),
              size: 'small',
            },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(
            Mui.Box,
            { key: 'catalog-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            picker({
              name: 'catalog',
              label: 'Catalog',
              value: form.catalog || '',
              choices: catalogs,
              emptyLabel: '(the server\'s default)',
              onChange: set('catalog'),
              helperText: 'Optional: the session\'s catalog, and the one the Data tree shows',
            }),
            h(
              Mui.Button,
              {
                key: 'list',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List catalogs',
            ),
          ),
          picker({
            name: 'schema',
            label: 'Schema',
            value: form.schema || '',
            choices: schemas,
            emptyLabel: '(the server\'s default)',
            onChange: set('schema'),
            helperText: 'Optional: unqualified names look here first; dbt builds models here',
          }),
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
            'Queries go to the server over Arrow Flight SQL (gRPC) and come back as Arrow data; the SQL is that of the engine behind it (DuckDB SQL for GizmoSQL). Stop cancels the running statement. dbt projects use the dbt-gizmosql adapter, which needs a GizmoSQL server with DuckDB and a user name and password.',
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
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#1F5F8B',
            Form: FlightSqlForm,
            listDetails: (conn) =>
              `${conn.tls ? 'grpc+tls' : 'grpc'}://${conn.host}:${conn.port || DEFAULT_PORT}${conn.catalog ? `/${conn.catalog}` : ''}`,
            // The profile holds the catalog and schema themselves; the login
            // comes from the keystore.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, authFieldsOf, SERVER_FIELDS, ADVANCED_FIELDS, AUTH_OPTIONS },
    };
  },
);
