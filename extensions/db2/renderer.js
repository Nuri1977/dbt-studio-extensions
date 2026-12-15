// UI half of the IBM Db2 extension: the tiles, forms and icons of the two
// Db2 connections. A plain script in AMD shape, written without a build
// step so the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.db2',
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

    const SQL_RULES = { quote: 'double', folding: 'upper', limit: 'fetch' };

    // The same facts as in main.js.
    const descriptors = {
      db2: {
        type: 'db2',
        displayName: 'IBM Db2',
        capabilities: { dbt: true },
        sql: { rules: SQL_RULES },
      },
      db2i: {
        type: 'db2i',
        displayName: 'IBM Db2 for i',
        capabilities: { dbt: true },
        sql: { rules: SQL_RULES },
      },
    };

    // A plain database icon with the label under it (not IBM's logo).
    const iconFor = (label, color) =>
      `data:image/svg+xml;utf8,${encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
          `<g fill="none" stroke="${color}" stroke-width="3">` +
          '<ellipse cx="24" cy="9" rx="15" ry="5"/>' +
          '<path d="M9 9v18c0 2.8 6.7 5 15 5s15-2.2 15-5V9"/>' +
          '<path d="M9 18c0 2.8 6.7 5 15 5s15-2.2 15-5"/></g>' +
          `<text x="24" y="45" text-anchor="middle" font-family="Arial,sans-serif" ` +
          `font-size="12" font-weight="700" fill="${color}">${label}</text></svg>`,
      )}`;

    const icons = {
      db2: iconFor('Db2', '#0F62FE'),
      db2i: iconFor('Db2 i', '#0043CE'),
    };

    // The fields of each form, in order. `advanced` ones are under a fold.
    const FIELDS = {
      db2: [
        { name: 'host', label: 'Host', required: true },
        { name: 'port', label: 'Port', helperText: '50000, or the TLS port' },
        { name: 'database', label: 'Database', required: true },
        { name: 'schema', label: 'Schema', helperText: 'Default schema; dbt builds models here' },
        { name: 'username', label: 'Username' },
        { name: 'password', label: 'Password', type: 'password' },
        { name: 'ssl', label: 'Use TLS (SSL)', checkbox: true },
        { name: 'sslServerCertificate', label: 'Server CA certificate (path)', advanced: true },
        { name: 'extraOptions', label: 'Extra CLI options', helperText: 'KEY=value;KEY=value', advanced: true },
        { name: 'schemaFilter', label: 'Schemas to show', helperText: 'Comma-separated; empty shows all but system schemas', advanced: true },
        { name: 'pythonPath', label: 'Python executable', helperText: 'Empty: the Python of your dbt install', advanced: true },
      ],
      db2i: [
        { name: 'host', label: 'System (host)', required: true },
        { name: 'database', label: 'Database (RDB name)', helperText: 'Optional' },
        { name: 'schema', label: 'Default library (schema)', helperText: 'dbt builds models here' },
        { name: 'username', label: 'User profile' },
        { name: 'password', label: 'Password', type: 'password' },
        { name: 'odbcDriver', label: 'ODBC driver', advanced: true, helperText: 'As installed with IBM i Access Client Solutions' },
        { name: 'schemaFilter', label: 'Libraries to show', helperText: 'Comma-separated; empty shows all but Q* and SYS*', advanced: true },
        { name: 'pythonPath', label: 'Python executable', helperText: 'Empty: the Python of your dbt install', advanced: true },
      ],
    };

    const EMPTY = {
      db2: {
        host: 'localhost',
        port: 50000,
        database: '',
        schema: '',
        username: '',
        password: '',
        ssl: false,
        sslServerCertificate: '',
        extraOptions: '',
        schemaFilter: '',
        pythonPath: '',
      },
      db2i: {
        host: '',
        database: '',
        schema: '',
        username: '',
        password: '',
        odbcDriver: 'IBM i Access ODBC Driver',
        schemaFilter: '',
        pythonPath: '',
      },
    };

    const TITLES = {
      db2: 'IBM Db2 Connection',
      db2i: 'IBM Db2 for i Connection',
    };

    const makeForm = (type) => {
      const DbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
        const navigate = Router.useNavigate();
        const saved = (connection || duplicateFrom || {}).connection;
        const [form, setForm] = React.useState(() => ({
          type,
          ...EMPTY[type],
          ...(saved && saved.type === type ? saved : {}),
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
                : { severity: 'error', text: 'Db2 did not answer.' },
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

        // Db2 folds unquoted names to upper case, and so do its catalogs.
        const toSave = () => ({
          ...form,
          type,
          ...(type === 'db2' ? { port: Number(form.port) || 50000 } : {}),
          schema: (form.schema || '').trim().toUpperCase(),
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

        const renderField = (spec) => {
          if (spec.checkbox) {
            return h(Mui.FormControlLabel, {
              key: spec.name,
              label: spec.label,
              control: h(Mui.Checkbox, {
                checked: Boolean(form[spec.name]),
                onChange: set(spec.name),
              }),
            });
          }
          return h(Mui.TextField, {
            key: spec.name,
            label: spec.label,
            value: form[spec.name] == null ? '' : form[spec.name],
            onChange: set(spec.name),
            size: 'small',
            type: spec.type,
            required: spec.required,
            helperText: spec.helperText,
          });
        };

        const required = FIELDS[type].every(
          (spec) => !spec.required || String(form[spec.name] || '').trim(),
        );

        return h(
          Mui.Box,
          { sx: { width: '100%', p: 3 } },
          h(studio.ConnectionHeader, {
            title: TITLES[type],
            imageSource: icons[type],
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
              helperText:
                form.name && !nameCheck.isValid ? nameCheck.message : '',
            }),
            ...FIELDS[type].filter((spec) => !spec.advanced).map(renderField),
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
            ...(showAdvanced
              ? FIELDS[type].filter((spec) => spec.advanced).map(renderField)
              : []),
            h(
              Mui.Alert,
              { key: 'driver-note', severity: 'info' },
              type === 'db2'
                ? 'Queries run through the ibm_db driver of the ibm-dbt-db2 adapter. Install it in Settings > dbt Core first.'
                : 'Queries run through pyodbc (from the dbt-db2fori adapter in Settings > dbt Core) and the IBM i Access ODBC Driver, which you install from IBM.',
            ),
            status &&
              h(
                Mui.Alert,
                { key: 'status', severity: status.severity },
                status.text,
              ),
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
      return DbForm;
    };

    const listDetails = {
      db2: (conn) =>
        `${conn.host}:${conn.port || 50000}/${conn.database || ''}${
          conn.schema ? ` (${conn.schema})` : ''
        }`,
      db2i: (conn) => `${conn.host}${conn.schema ? ` (${conn.schema})` : ''}`,
    };

    return {
      // For the tests.
      internals: { storeLogin },
      activate(api) {
        ['db2', 'db2i'].forEach((type) => {
          api.connections.register({
            descriptor: descriptors[type],
            ui: {
              icon: icons[type],
              accentColor: '#0F62FE',
              Form: makeForm(type),
              listDetails: listDetails[type],
              // Set as db-<field>-<connection name> before dbt and Rosetta
              // run (the user name and password come from the keystore).
              envFields: ['dbname', 'schema'],
            },
          });
        });
      },
    };
  },
);
