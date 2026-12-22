// UI half of the Machbase Neo extension: the tile, form and icon of a
// Machbase Neo connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.machbase',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Machbase,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'machbase',
      displayName: 'Machbase Neo',
      aliases: [
        'machbase-neo',
        'machbase'
      ],
      capabilities: {
        dbt: false
      },
      sql: {
        rules: {
          quote: 'double',
          folding: 'upper',
          limit: 'limit'
        }
      },
      lineageDialect: 'generic'
    };

    const DEFAULT_PORT = 5654;
    const DEFAULT_JDBC_PORT = 5656;
    const DEFAULT_TIME_ZONE = 'UTC';

    // A plain tile with a line chart and the letters MB (assets/logo.svg),
    // not the vendor's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk1hY2hiYXNlIE5lbzwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzJCNUQ4QyIvPjxwb2x5bGluZSBwb2ludHM9IjQsMTEgOCw3IDExLDkuNSAxNSw0LjUgMjAsOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBvcGFjaXR5PSIwLjciLz48dGV4dCB4PSIxMiIgeT0iMjAuMiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNy41IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5NQjwvdGV4dD48L3N2Zz4K';

    const AUTH_OPTIONS = [
      {
        value: 'password',
        label: 'User name and password',
        fields: [
          {
            name: 'username',
            label: 'User',
            required: true,
            helperText: 'sys on a new server'
          },
          {
            name: 'password',
            label: 'Password',
            type: 'password',
            required: true
          }
        ]
      },
      {
        value: 'token',
        label: 'API token',
        fields: [
          {
            name: 'token',
            label: 'API token',
            type: 'password',
            required: true,
            helperText: 'Made with "token gen <name>" in the neo shell. Sent as "Authorization: Bearer <token>".'
          }
        ]
      },
      {
        value: 'none',
        label: 'No sign-in (token authentication off)',
        fields: []
      }
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    // Fields shown for every sign-in, after it.
    const MAIN_FIELDS = [
      {
        name: 'timeZone',
        label: 'Time zone',
        helperText: 'Date-times are shown in this zone: UTC, Local (the server\'s) or a name such as Asia/Seoul.'
      }
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'jdbcPort',
        label: 'JDBC (native) port',
        helperText: 'For the Rosetta CLI only: the Machbase native port, 5656 by default.'
      }
    ];

    const VERSION_CHANNEL = 'machbase:server-version';

    // Every secret field of every sign-in: only those of the chosen one are
    // kept.
    const SECRET_FIELDS = Array.from(
      new Set(
        AUTH_OPTIONS.flatMap((option) => option.fields.filter((field) => field.type === 'password').map((field) => field.name)),
      ),
    );

    const emptyConnection = (name) => ({ type: 'machbase', name: name || '', host: 'localhost', port: DEFAULT_PORT, authType: 'password', username: 'sys', password: '', token: '', https: false, trustServerCertificate: false, timeZone: DEFAULT_TIME_ZONE, jdbcPort: DEFAULT_JDBC_PORT });

    // Where Studio reads the connection's fields before a Rosetta command
    // runs (db-<field>-<connection name>).
    const ENV_FIELD_SOURCES = {};
    const envFieldValue = (conn, field) => {
      const source = ENV_FIELD_SOURCES[field];
      return source && conn[source] != null ? String(conn[source]) : '';
    };

    // Puts the login and the env fields in Studio's keystore
    // (db-user-<name>, db-password-<name>, db-token-<name>,
    // db-<field>-<name>), the way Studio's own forms do on save. A sign-in
    // without a password or token removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const fields = authFieldsOf(conn.authType).map((field) => field.name);
      await put(fields.includes('username') ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(fields.includes('password') ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(fields.includes('token') ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
      if (secure.setConnectionField) {
        for (const field of Object.keys(ENV_FIELD_SOURCES)) {
          const value = envFieldValue(conn, field);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for the version.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ConnectionForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'machbase' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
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
        onSuccess: async (ok) => {
          if (ok !== true) {
            setStatus({ severity: 'error', text: 'Machbase Neo did not answer SELECT 1.' });
            return;
          }
          setStatus({ severity: 'success', text: 'Connected.' });
          // The server's version, when the main half can tell it.
          if (!ipc) return;
          try {
            const answer = await ipc.invoke(VERSION_CHANNEL, toSave());
            if (answer && answer.ok && answer.version) {
              setStatus({ severity: 'success', text: `Connected to Machbase ${answer.version}.` });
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

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : AUTH_OPTIONS[0].value;
      const authFields = authFieldsOf(authType);

      const toSave = () => {
        const result = {
          ...form,
          type: 'machbase',
          authType,
          host: String(form.host || '').trim(),
          port: Number(form.port) || DEFAULT_PORT,
          jdbcPort: Number(form.jdbcPort) || DEFAULT_JDBC_PORT,
          timeZone: String(form.timeZone || '').trim() || DEFAULT_TIME_ZONE,
          https: Boolean(form.https),
          trustServerCertificate: Boolean(form.https && form.trustServerCertificate),
        };
        const fields = authFields.map((field) => field.name);
        if (fields.includes('username')) result.username = String(form.username || '').trim();
        else result.username = '';
        if (fields.includes('token')) result.token = String(form.token || '').trim();
        SECRET_FIELDS.forEach((field) => {
          if (!fields.includes(field)) result[field] = '';
        });
        return result;
      };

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

      function checkbox(name, label) {
        return h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });
      }

      const reachable =
        Boolean(String(form.host || '').trim()) &&
        authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Machbase Neo Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'The Machbase Neo server, without http://' }),
          renderField({ name: 'port', label: 'Port', helperText: 'The HTTP port: 5654' }),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          ...MAIN_FIELDS.map(renderField),
          checkbox('https', 'Use HTTPS'),
          form.https && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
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
          h(Mui.Alert, { key: 'driver-note', severity: 'info' }, 'Studio connects over the Machbase Neo HTTP API (port 5654), with no driver to install, and runs Machbase SQL. There is no dbt adapter for Machbase, so this connection has no dbt profile.'),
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
            accentColor: '#2B5D8C',
            Form: ConnectionForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}${conn.https ? ' (https)' : ''}`,
            // Set as db-<field>-<connection name> before Rosetta runs (the
            // user name, password and token come from the keystore).
            envFields: Object.keys(ENV_FIELD_SOURCES),
            envFieldValue,
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, envFieldValue, AUTH_OPTIONS },
    };
  },
);
