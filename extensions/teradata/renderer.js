// UI half of the Teradata extension: the tile, form and icon of the
// Teradata connection. A plain script in AMD shape, written without a build
// step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.teradata',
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
      type: 'teradata',
      displayName: 'Teradata',
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'top' } },
    };

    const COLOR = '#F37440';

    // Teradata's logo mark, from Teradata's own Covalent icon set (github.com/Teradata/covalent, libs/icons/svgs/teradata.svg), in Teradata orange (#F37440).
    const icon = 'data:image/svg+xml;base64,PHN2ZyBmaWxsPSIjRjM3NDQwIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBkPSJNMyAxYTIgMiAwIDAgMC0yIDJ2MThhMiAyIDAgMCAwIDIgMmgxOGEyIDIgMCAwIDAgMi0yVjNhMiAyIDAgMCAwLTItMkgzWm00LjcwNyA0LjE3NHY5LjI4M2MwIDIuNjc4IDEuMzIgMy45MTMgNC4xNSAzLjkxNWgxLjcwNHYtMi40NDdoLTEuNzAzYy0uODA5IDAtMS4zODQtLjM2MS0xLjM4NC0xLjQ2OHYtNC4yODFoMy4wOXYtMi40NWgtMy4wOVY1LjE3NEg3LjcwN1ptNy40NTQgMTAuOTQ1YTEuNDY4IDEuNDY4IDAgMSAwIDIuMDc2IDIuMDc2IDEuNDY4IDEuNDY4IDAgMCAwLTIuMDc2LTIuMDc2WiIvPjwvc3ZnPg==';

    const option = (value, label) => ({ value, label: label || value });

    // The fields of the form, in order. `advanced` ones are under a fold.
    const FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The Vantage system, without a port' },
      { name: 'port', label: 'Port', helperText: '1025, the database port' },
      {
        name: 'logmech',
        label: 'Sign-in method',
        options: [option('TD2', 'TD2 (Teradata user)'), option('LDAP', 'LDAP (directory user)')],
      },
      { name: 'username', label: 'Username', required: true },
      { name: 'password', label: 'Password', type: 'password' },
      { name: 'database', label: 'Default database', required: true, helperText: 'dbt builds models here' },
      {
        name: 'sslmode',
        label: 'TLS',
        options: [
          option('PREFER', 'PREFER (TLS when the system offers it)'),
          option('REQUIRE'),
          option('VERIFY-CA'),
          option('VERIFY-FULL'),
          option('ALLOW'),
          option('DISABLE'),
        ],
      },
      {
        name: 'tmode',
        label: 'Transaction mode',
        advanced: true,
        options: [option('ANSI', 'ANSI (what dbt-teradata expects)'), option('TERA')],
      },
      { name: 'sslca', label: 'CA certificate file (PEM)', helperText: 'For VERIFY-CA and VERIFY-FULL', advanced: true },
      { name: 'encryptdata', label: 'Encrypt data without TLS (encryptdata)', checkbox: true, advanced: true },
      { name: 'extraOptions', label: 'Extra driver settings', helperText: 'name=value;name=value (teradatasql connection parameters)', advanced: true },
      { name: 'schemaFilter', label: 'Databases to show', helperText: 'Comma-separated; empty shows all but system databases', advanced: true },
      { name: 'pythonPath', label: 'Python executable', helperText: 'Empty: the Python of your dbt install', advanced: true },
    ];

    const EMPTY = {
      host: '',
      port: 1025,
      logmech: 'TD2',
      username: '',
      password: '',
      database: '',
      sslmode: 'PREFER',
      tmode: 'ANSI',
      sslca: '',
      encryptdata: false,
      extraOptions: '',
      schemaFilter: '',
      pythonPath: '',
    };

    const TeradataForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        type: 'teradata',
        ...EMPTY,
        ...(saved && saved.type === 'teradata' ? saved : {}),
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
              : { severity: 'error', text: 'Teradata did not answer.' },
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

      const toSave = () => ({
        ...form,
        type: 'teradata',
        host: (form.host || '').trim(),
        port: Number(form.port) || 1025,
        database: (form.database || '').trim(),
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
        if (spec.options) {
          return h(
            Mui.TextField,
            {
              key: spec.name,
              select: true,
              label: spec.label,
              value: form[spec.name] || spec.options[0].value,
              onChange: set(spec.name),
              size: 'small',
              helperText: spec.helperText,
            },
            ...spec.options.map((choice) =>
              h(Mui.MenuItem, { key: choice.value, value: choice.value }, choice.label),
            ),
          );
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

      const required = FIELDS.every(
        (spec) => !spec.required || String(form[spec.name] || '').trim(),
      );

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Teradata Connection',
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
          ...FIELDS.filter((spec) => !spec.advanced).map(renderField),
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
          ...(showAdvanced ? FIELDS.filter((spec) => spec.advanced).map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Queries run through Teradata's teradatasql driver, which comes with the dbt-teradata adapter. Install it in Settings > dbt Core first.",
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

    const listDetails = (conn) =>
      `${conn.host}:${conn.port || 1025}${conn.database ? ` (${conn.database})` : ''}`;

    // The Rosetta CLI's main.conf reads ${db-dbname-<name>} and
    // ${db-schema-<name>}; on Teradata both are the default database.
    const envFieldValue = (conn, field) => {
      if (field === 'dbname' || field === 'schema') return conn.database || undefined;
      if (field === 'host') return conn.host || undefined;
      if (field === 'port') return String(conn.port || 1025);
      return undefined;
    };

    return {
      // For the tests.
      internals: { storeLogin },
      activate(api) {
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: COLOR,
            Form: TeradataForm,
            listDetails,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue,
          },
        });
      },
    };
  },
);
