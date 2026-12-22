// UI half of the Apache Pinot extension: the tile, form and icon of a
// Apache Pinot connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.pinot',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Apache Pinot, so the connection has no dbt profile.
    const descriptor = {
      type: 'pinot',
      displayName: 'Apache Pinot',
      aliases: [
        'apache-pinot'
      ],
      capabilities: {
        dbt: false
      },
      sql: {
        rules: {
          quote: 'double',
          folding: 'none',
          limit: 'limit'
        }
      },
      lineageDialect: 'pinot'
    };

    const DEFAULT_PORT = 8099;

    // Apache Pinot's own logo (the wine glass of apache.org/logos/res/pinot), as
    // Studio shows its built-in databases with their own logos.
    const icon = 'data:image/png;base64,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';

    const AUTH_OPTIONS = [
      {
        value: 'none',
        label: 'No sign-in',
        fields: []
      },
      {
        value: 'basic',
        label: 'User name and password (basic auth)',
        fields: [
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
        ]
      },
      {
        value: 'token',
        label: 'Access token (Bearer)',
        fields: [
          {
            name: 'token',
            label: 'Token',
            type: 'password',
            required: true,
            helperText: 'Sent as Authorization: Bearer <token>'
          }
        ]
      }
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    // Fields shown for every sign-in, after it.
    const MAIN_FIELDS = [
      {
        name: 'controllerHost',
        label: 'Controller host',
        helperText: 'For the Data tree and the table list. Empty means the Broker host.'
      },
      {
        name: 'controllerPort',
        label: 'Controller port',
        helperText: '9000 by default'
      }
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'multistage',
        type: 'checkbox',
        label: 'Use the multi-stage engine (joins, subqueries, window functions)'
      },
      {
        name: 'timeoutMs',
        label: 'Query timeout in milliseconds',
        helperText: '120000 by default'
      }
    ];

    // The connection field that the "List tables" button fills, or null.
    const LIST_TARGET = null;
    const LIST_CHANNEL = 'pinot:list-tables';

    // Every secret field of every sign-in: only those of the chosen one are
    // kept.
    const SECRET_FIELDS = Array.from(
      new Set(
        AUTH_OPTIONS.flatMap((option) => option.fields.filter((field) => field.type === 'password').map((field) => field.name)),
      ),
    );

    const emptyConnection = (name) => ((name) => ({ type: 'pinot', name, host: 'localhost', port: DEFAULT_PORT, controllerHost: '', controllerPort: '9000', authType: 'none', username: '', password: '', token: '', https: false, trustServerCertificate: false, multistage: true, timeoutMs: '' }))(name || '');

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
        ...(saved && saved.type === 'pinot' ? saved : {}),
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
        onSuccess: (ok) =>
          setStatus(
            ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Pinot did not answer SELECT 1.' },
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

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : AUTH_OPTIONS[0].value;
      const authFields = authFieldsOf(authType);

      const toSave = () => {
        const result = {
          ...form,
          type: 'pinot',
          authType,
          host: String(form.host || '').trim(),
          port: Number(form.port) || DEFAULT_PORT,
          https: Boolean(form.https),
          trustServerCertificate: Boolean(form.https && form.trustServerCertificate),
        };
        [...MAIN_FIELDS, ...ADVANCED_FIELDS].forEach((field) => {
          if (field.type !== 'checkbox') result[field.name] = String(form[field.name] == null ? '' : form[field.name]).trim();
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
                text: answer.items.length ? `Tables: ${answer.items.join(', ')}` : 'The cluster has no tables yet.',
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
          listing ? 'Listing...' : 'List tables',
        );
      }

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Pinot Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'A Broker, without http://' }),
          renderField({ name: 'port', label: 'Port', helperText: '8099 for a Broker (8000 in the quickstart)' }),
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
          h(Mui.Alert, { key: 'driver-note', severity: 'info' }, 'Studio connects over the Pinot Broker and Controller REST APIs, with no driver to install. Pinot has no INSERT or UPDATE in SQL; data comes from ingestion. There is no maintained dbt adapter for Pinot, so this connection has no dbt profile.'),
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
            accentColor: '#0B6E99',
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
