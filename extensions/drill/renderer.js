// UI half of the Apache Drill extension: the tile, form and icon of an
// Apache Drill connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.drill',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Apache Drill, so the connection has no dbt profile.
    const descriptor = {
      type: 'drill',
      displayName: 'Apache Drill',
      aliases: [
        'apache-drill',
        'drillbit'
      ],
      capabilities: {
        dbt: false
      },
      sql: {
        rules: {
          quote: 'backtick',
          folding: 'none',
          limit: 'limit'
        }
      },
      lineageDialect: 'generic'
    };

    const DEFAULT_PORT = 8047;
    const DEFAULT_JDBC_PORT = 31010;

    // A plain tile with the letters DR (assets/logo.svg), not the project's
    // logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFwYWNoZSBEcmlsbDwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzFGNkZCMiIvPjxwYXRoIGQ9Ik0xMiAzLjIgMTUuNiA5SDguNHoiIGZpbGw9IiNGRkZGRkYiLz48cmVjdCB4PSIxMC42IiB5PSI5IiB3aWR0aD0iMi44IiBoZWlnaHQ9IjMuNCIgZmlsbD0iI0ZGRkZGRiIvPjx0ZXh0IHg9IjEyIiB5PSIyMC42IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI3IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5EUjwvdGV4dD48L3N2Zz4K';

    const LOGIN_FIELDS = [
      {
        name: 'username',
        label: 'User',
        required: true
      },
      {
        name: 'password',
        label: 'Password',
        type: 'password',
        required: true
      }
    ];

    const AUTH_OPTIONS = [
      {
        value: 'none',
        label: 'No sign-in',
        fields: []
      },
      {
        value: 'form',
        label: 'User name and password (web login, FORM)',
        fields: LOGIN_FIELDS
      },
      {
        value: 'basic',
        label: 'User name and password (HTTP basic, BASIC)',
        fields: LOGIN_FIELDS
      }
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    // Fields shown for every sign-in, after it.
    const MAIN_FIELDS = [
      {
        name: 'defaultSchema',
        label: 'Default schema',
        helperText: 'Optional: where names without a schema are looked up, such as dfs.tmp. List schemas fills the picker.'
      }
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'fileSchemas',
        label: 'Workspaces whose files are listed',
        helperText: 'Optional: file workspaces, separated by commas (dfs.tmp, dfs.data). Empty lists the writable ones. Their files and folders show as tables in the Data tree.'
      },
      {
        name: 'jdbcPort',
        label: 'JDBC (user) port',
        helperText: 'For the Rosetta CLI only: the Drillbit user port, 31010 by default.'
      }
    ];

    // The connection field that the "List schemas" button fills, or null.
    const LIST_TARGET = 'defaultSchema';
    const LIST_CHANNEL = 'drill:list-schemas';
    const VERSION_CHANNEL = 'drill:server-version';

    // Every secret field of every sign-in: only those of the chosen one are
    // kept.
    const SECRET_FIELDS = Array.from(
      new Set(
        AUTH_OPTIONS.flatMap((option) => option.fields.filter((field) => field.type === 'password').map((field) => field.name)),
      ),
    );

    const emptyConnection = (name) => ({ type: 'drill', name: name || '', host: 'localhost', port: DEFAULT_PORT, authType: 'none', username: '', password: '', https: false, trustServerCertificate: false, defaultSchema: '', fileSchemas: '', jdbcPort: DEFAULT_JDBC_PORT });

    // Where Studio reads the connection's fields before a Rosetta command
    // runs (db-<field>-<connection name>).
    const ENV_FIELD_SOURCES = {};
    const envFieldValue = (conn, field) => {
      const source = ENV_FIELD_SOURCES[field];
      return source && conn[source] != null ? String(conn[source]) : '';
    };

    // Puts the login and the env fields in Studio's keystore
    // (db-user-<name>, db-password-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. A sign-in without a password removes
    // an old one.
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

    // Set by activate: how the form asks the main half for lists.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ConnectionForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'drill' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [items, setItems] = React.useState([]);
      const [listing, setListing] = React.useState(false);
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
            setStatus({ severity: 'error', text: 'Drill did not answer SELECT 1.' });
            return;
          }
          setStatus({ severity: 'success', text: 'Connected.' });
          // The Drillbit's version, when the main half can tell it.
          if (!ipc) return;
          try {
            const answer = await ipc.invoke(VERSION_CHANNEL, toSave());
            if (answer && answer.ok && answer.version) {
              setStatus({ severity: 'success', text: `Connected to Apache Drill ${answer.version}.` });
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
          type: 'drill',
          authType,
          host: String(form.host || '').trim(),
          port: Number(form.port) || DEFAULT_PORT,
          jdbcPort: Number(form.jdbcPort) || DEFAULT_JDBC_PORT,
          https: Boolean(form.https),
          trustServerCertificate: Boolean(form.https && form.trustServerCertificate),
        };
        [...MAIN_FIELDS, ...ADVANCED_FIELDS].forEach((field) => {
          if (field.type !== 'checkbox' && field.name !== 'jdbcPort') {
            result[field.name] = String(form[field.name] == null ? '' : form[field.name]).trim();
          }
        });
        const fields = authFields.map((field) => field.name);
        if (fields.includes('username')) result.username = String(form.username || '').trim();
        else result.username = '';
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

      // Asks the main half for the server's list.
      const list = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setItems(answer.items);
            if (!LIST_TARGET) {
              setStatus({
                severity: 'success',
                text: answer.items.length ? `Schemas: ${answer.items.join(', ')}` : 'Drill shows no schemas.',
              });
            }
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) => {
        if (spec.type === 'checkbox') return checkbox(spec.name, spec.label);
        if (spec.options) {
          return h(
            Mui.TextField,
            {
              key: spec.name,
              select: true,
              label: spec.label,
              value: form[spec.name] == null ? '' : form[spec.name],
              onChange: set(spec.name),
              size: 'small',
              helperText: spec.helperText,
            },
            ...spec.options.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          );
        }
        if (spec.name === LIST_TARGET) {
          return h(
            Mui.Box,
            { key: `${spec.name}-row`, sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.Autocomplete, {
              freeSolo: true,
              options: items,
              inputValue: form[spec.name] == null ? '' : String(form[spec.name]),
              onInputChange: (_event, value) => change(spec.name, value || ''),
              sx: { flex: 1 },
              renderInput: (params) =>
                h(Mui.TextField, {
                  ...params,
                  label: spec.label,
                  size: 'small',
                  required: spec.required,
                  helperText: spec.helperText,
                }),
            }),
            listButton(),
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

      function checkbox(name, label) {
        return h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });
      }

      const reachable =
        Boolean(String(form.host || '').trim()) &&
        [...authFields, ...MAIN_FIELDS]
          .filter((spec) => spec.name !== LIST_TARGET)
          .every((spec) => !spec.required || String(form[spec.name] || '').trim());

      function listButton() {
        return h(
          Mui.Button,
          {
            key: 'list',
            type: 'button',
            size: 'small',
            variant: 'outlined',
            onClick: list,
            disabled: !ipc || listing || !reachable,
            sx: LIST_TARGET ? { mt: 0.5, whiteSpace: 'nowrap' } : { alignSelf: 'flex-start' },
          },
          listing ? 'Listing...' : 'List schemas',
        );
      }

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Drill Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'A Drillbit, without http://' }),
          renderField({ name: 'port', label: 'Port', helperText: 'The web (REST) port: 8047' }),
          AUTH_OPTIONS.length > 1 &&
            h(
              Mui.TextField,
              { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
              ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
            ),
          ...authFields.map(renderField),
          ...MAIN_FIELDS.map(renderField),
          !LIST_TARGET && listButton(),
          checkbox('https', 'Use HTTPS'),
          form.https && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          ADVANCED_FIELDS.length > 0 &&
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
          h(Mui.Alert, { key: 'driver-note', severity: 'info' }, 'Studio connects over the Drill REST API (port 8047), with no driver to install, and runs Drill SQL. There is no maintained dbt adapter for Drill, so this connection has no dbt profile.'),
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
            accentColor: '#1F6FB2',
            Form: ConnectionForm,
            listDetails: (conn) => ((conn, port) => `${conn.host}:${conn.port || port}${conn.https ? ' (https)' : ''}`)(conn, DEFAULT_PORT),
            // Set as db-<field>-<connection name> before Rosetta runs (the
            // user name and password come from the keystore).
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
