// UI half of the Apache Druid extension: the tile, form and icon of a
// Apache Druid connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.druid',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Apache Druid, so the connection has no dbt profile.
    const descriptor = {
      type: 'druid',
      displayName: 'Apache Druid',
      aliases: [
        'apache-druid'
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
      lineageDialect: 'druid'
    };

    const DEFAULT_PORT = 8888;

    // Apache Druid's own logo (the D mark of apache.org/logos/res/druid), as Studio
    // shows its built-in databases with their own logos.
    const icon = 'data:image/png;base64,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';

    const AUTH_OPTIONS = [
      {
        value: 'none',
        label: 'No sign-in',
        fields: []
      },
      {
        value: 'basic',
        label: 'User name and password (basic security)',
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
      }
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    // Fields shown for every sign-in, after it.
    const MAIN_FIELDS = [];

    const ADVANCED_FIELDS = [
      {
        name: 'timeZone',
        label: 'Time zone of the SQL session',
        helperText: 'Optional: an IANA zone such as Europe/Skopje (sqlTimeZone). Empty means UTC.'
      }
    ];

    // The connection field that the "List datasources" button fills, or null.
    const LIST_TARGET = null;
    const LIST_CHANNEL = 'druid:list-datasources';

    // Every secret field of every sign-in: only those of the chosen one are
    // kept.
    const SECRET_FIELDS = Array.from(
      new Set(
        AUTH_OPTIONS.flatMap((option) => option.fields.filter((field) => field.type === 'password').map((field) => field.name)),
      ),
    );

    const emptyConnection = (name) => ((name) => ({ type: 'druid', name, host: 'localhost', port: DEFAULT_PORT, authType: 'none', username: '', password: '', https: false, trustServerCertificate: false, timeZone: '' }))(name || '');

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
        ...(saved && saved.type === 'druid' ? saved : {}),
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
            ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Druid did not answer SELECT 1.' },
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
          type: 'druid',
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
                text: answer.items.length ? `Datasources: ${answer.items.join(', ')}` : 'The cluster has no datasources yet.',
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
          listing ? 'Listing...' : 'List datasources',
        );
      }

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Druid Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'The Router (or a Broker), without http://' }),
          renderField({ name: 'port', label: 'Port', helperText: '8888 for the Router, 8082 for a Broker; 9088 and 8282 with TLS' }),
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
          h(Mui.Alert, { key: 'driver-note', severity: 'info' }, 'Studio connects over the Druid SQL API, with no driver to install. INSERT and REPLACE run as ingestion tasks. There is no maintained dbt adapter for Druid, so this connection has no dbt profile.'),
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
            accentColor: '#29F1FB',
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
