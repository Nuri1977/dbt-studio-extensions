// UI half of the Microsoft SQL Server extension: the tile, form and icon of
// a SQL Server connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.sqlserver',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // Writes the user name and password to Studio's keystore under the
    // connection's name (an empty one is removed), so dbt finds them.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, conn.name);
        else if (remove) await remove(conn.name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // The same facts as in main.js.
    const descriptor = {
      type: 'sqlserver',
      displayName: 'SQL Server',
      aliases: ['mssql'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
      lineageDialect: 'tsql',
    };

    // A plain database icon with the label under it (not Microsoft's logo).
    const icon = `data:image/svg+xml;utf8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
        '<g fill="none" stroke="#C4262E" stroke-width="3">' +
        '<ellipse cx="24" cy="9" rx="15" ry="5"/>' +
        '<path d="M9 9v18c0 2.8 6.7 5 15 5s15-2.2 15-5V9"/>' +
        '<path d="M9 18c0 2.8 6.7 5 15 5s15-2.2 15-5"/></g>' +
        '<text x="24" y="45" text-anchor="middle" font-family="Arial,sans-serif" ' +
        'font-size="11" font-weight="700" fill="#C4262E">MSSQL</text></svg>',
    )}`;

    const AUTH_OPTIONS = [
      { value: 'sql', label: 'SQL Server login' },
      { value: 'entra-password', label: 'Microsoft Entra ID: user and password' },
      { value: 'entra-service-principal', label: 'Microsoft Entra ID: service principal' },
      { value: 'entra-default', label: 'Microsoft Entra ID: default credential (az login, managed identity)' },
    ];

    // The sign-in fields of each method, in order. A service principal's
    // client id and secret are kept as username and password, so they go
    // to Studio's keystore like other secrets.
    const AUTH_FIELDS = {
      sql: [
        { name: 'username', label: 'Username', required: true },
        { name: 'password', label: 'Password', type: 'password' },
      ],
      'entra-password': [
        { name: 'username', label: 'User', required: true, helperText: 'user@yourcompany.com' },
        { name: 'password', label: 'Password', type: 'password' },
        {
          name: 'clientId',
          label: 'Client ID',
          required: true,
          helperText: 'An app registration that allows public client sign-in',
        },
        { name: 'tenantId', label: 'Tenant ID', helperText: 'Optional' },
      ],
      'entra-service-principal': [
        { name: 'tenantId', label: 'Tenant ID', required: true },
        { name: 'username', label: 'Client ID', required: true },
        { name: 'password', label: 'Client secret', type: 'password' },
      ],
      'entra-default': [
        {
          name: 'clientId',
          label: 'Managed identity client ID',
          helperText: 'Optional: only for a user-assigned managed identity',
        },
      ],
    };

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'For Azure SQL: yourserver.database.windows.net' },
      { name: 'port', label: 'Port', helperText: '1433 by default' },
      { name: 'database', label: 'Database' },
      { name: 'schema', label: 'Schema', helperText: 'Default schema; dbt builds models here (dbo if empty)' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'odbcDriver',
        label: 'ODBC driver (for dbt, optional)',
        helperText: 'Leave empty to use mssql-python. Name an installed Microsoft ODBC driver to use pyodbc instead.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'sqlserver',
      name: name || '',
      host: 'localhost',
      port: 1433,
      database: '',
      schema: 'dbo',
      authType: 'sql',
      username: '',
      password: '',
      tenantId: '',
      clientId: '',
      encrypt: true,
      trustServerCertificate: false,
      odbcDriver: '',
    });

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const SqlServerForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'sqlserver' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);

      // Studio's keystore, where dbt reads the login (db-user-<name>,
      // db-password-<name>). Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const [isStoring, setIsStoring] = React.useState(false);
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(
        existing,
        connection && connection.id,
      );
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) =>
          setStatus({
            severity: 'error',
            text: `${message}: ${(error && error.message) || error}`,
          }),
      });
      const { mutate: create, isLoading: isCreating } =
        studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } =
        studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'SQL Server did not answer.' },
          ),
        onError: (error) =>
          setStatus({
            severity: 'error',
            text: `Test failed: ${(error && error.message) || error}`,
          }),
      });

      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        setStatus(null);
        setForm((previous) => ({
          ...previous,
          [field]: inputType === 'checkbox' ? checked : value,
        }));
      };

      const authType = AUTH_FIELDS[form.authType] ? form.authType : 'sql';
      const authFields = AUTH_FIELDS[authType];

      const toSave = () => ({
        ...form,
        type: 'sqlserver',
        authType,
        host: String(form.host || '').trim(),
        port: Number(form.port) || 1433,
        schema: String(form.schema || '').trim() || 'dbo',
        // The default credential signs in without a user name or password.
        ...(authType === 'entra-default' ? { username: '', password: '' } : {}),
      });

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta command,
        // as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) {
          update({ connection: { id: connection.id, connection: toStore } });
        } else {
          create({ connection: toStore });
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
          control: h(Mui.Checkbox, {
            checked: Boolean(form[name]),
            onChange: set(name),
          }),
        });

      const required = [...SERVER_FIELDS, ...authFields].every(
        (spec) => !spec.required || String(form[spec.name] || '').trim(),
      );

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'SQL Server Connection',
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
            sx: {
              maxWidth: 500,
              mx: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            },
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
          h(
            Mui.TextField,
            {
              key: 'authType',
              select: true,
              label: 'Sign in with',
              value: authType,
              onChange: set('authType'),
              size: 'small',
            },
            ...AUTH_OPTIONS.map((option) =>
              h(Mui.MenuItem, { key: option.value, value: option.value }, option.label),
            ),
          ),
          ...authFields.map(renderField),
          checkbox('encrypt', 'Encrypt the connection (TLS)'),
          checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, local servers)'),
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
            'Studio connects on its own. dbt also needs the dbt-sqlserver adapter (Settings > dbt Core) and the mssql-python package in the same Python environment.',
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
      // For the tests.
      internals: { storeLogin },
      activate(api) {
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#C4262E',
            Form: SqlServerForm,
            listDetails: (conn) =>
              `${conn.host}:${conn.port || 1433}${conn.database ? `/${conn.database}` : ''}${
                conn.schema ? ` (${conn.schema})` : ''
              }`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) =>
              field === 'dbname' ? conn.database || '' : conn[field] == null ? '' : String(conn[field]),
          },
        });
      },
    };
  },
);
