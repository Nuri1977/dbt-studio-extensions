// UI half of the ScyllaDB extension: the tile, form and icon of a ScyllaDB
// connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.scylladb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // ScyllaDB, so the connection has no dbt profile.
    const descriptor = {
      type: 'scylladb',
      displayName: 'ScyllaDB',
      aliases: [
        'scylla',
        'scylla-db'
      ],
      capabilities: {
        dbt: false
      },
      sql: {
        rules: {
          quote: 'double',
          folding: 'lower',
          limit: 'limit'
        }
      },
      lineageDialect: 'cassandra'
    };

    const DEFAULT_PORT = 9042;
    const DEFAULT_TLS_PORT = 9142;

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlNjeWxsYURCPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjM0IyRjhGIi8+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjU1Ij48ZWxsaXBzZSBjeD0iMTIiIGN5PSI1IiByeD0iNiIgcnk9IjIiLz48cGF0aCBkPSJNNiA1djMuNWMwIDEuMSAyLjcgMiA2IDJzNi0uOSA2LTJWNSIvPjwvZz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iOSIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+U0M8L3RleHQ+PC9zdmc+Cg==';

    const AUTH_OPTIONS = [
      {
        value: 'none',
        label: 'No sign-in',
        fields: []
      },
      {
        value: 'password',
        label: 'User name and password',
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
    const MAIN_FIELDS = [
      {
        name: 'localDataCenter',
        label: 'Local data center',
        required: true,
        helperText: 'The data center the driver talks to: datacenter1 on a default install (nodetool status shows it; ScyllaDB Cloud names its own, such as AWS_US_EAST_1)'
      },
      {
        name: 'keyspace',
        label: 'Keyspace',
        helperText: 'Optional: the keyspace that unqualified table names belong to'
      }
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'consistency',
        label: 'Consistency level',
        helperText: 'For reads and writes from Studio',
        options: [
          {
            value: 'LOCAL_ONE',
            label: 'LOCAL_ONE (default)'
          },
          {
            value: 'ONE',
            label: 'ONE'
          },
          {
            value: 'LOCAL_QUORUM',
            label: 'LOCAL_QUORUM'
          },
          {
            value: 'QUORUM',
            label: 'QUORUM'
          },
          {
            value: 'EACH_QUORUM',
            label: 'EACH_QUORUM'
          },
          {
            value: 'ALL',
            label: 'ALL'
          }
        ]
      },
      {
        name: 'keyspaceFilter',
        label: 'Keyspaces shown in the Data tree',
        helperText: 'Optional: names separated by commas. Empty shows every keyspace but the system ones.'
      },
      {
        name: 'showIndexViews',
        label: 'Show the views behind secondary indexes (<index>_index) in the Data tree',
        type: 'checkbox'
      }
    ];

    // The connection field that the "List keyspaces" button fills, or null.
    const LIST_TARGET = 'keyspace';
    const LIST_CHANNEL = 'scylladb:list-keyspaces';
    const INFO_CHANNEL = 'scylladb:server-info';

    // Every secret field of every sign-in: only those of the chosen one are
    // kept.
    const SECRET_FIELDS = Array.from(
      new Set(
        AUTH_OPTIONS.flatMap((option) => option.fields.filter((field) => field.type === 'password').map((field) => field.name)),
      ),
    );

    const emptyConnection = (name) => ({
      type: 'scylladb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      localDataCenter: 'datacenter1',
      keyspace: '',
      authType: 'none',
      username: '',
      password: '',
      ssl: false,
      trustServerCertificate: false,
      caFile: '',
      consistency: 'LOCAL_ONE',
      keyspaceFilter: '',
      showIndexViews: true
    });

    // Where Studio reads the connection's fields before a Rosetta command
    // runs (db-<field>-<connection name>).
    const ENV_FIELD_SOURCES = {
      dbname: 'keyspace',
      schema: 'keyspace'
    };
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
        ...(saved && saved.type === 'scylladb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [items, setItems] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [asking, setAsking] = React.useState(false);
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
        onSuccess: (ok) => {
          if (ok !== true) {
            setStatus({ severity: 'error', text: 'ScyllaDB did not answer.' });
            return;
          }
          setStatus({ severity: 'success', text: 'Connected.' });
          // Then what the server is: version, nodes and shards.
          askInfo('Connected. ');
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
          type: 'scylladb',
          authType,
          host: String(form.host || '').trim(),
          port: Number(form.port) || (form.ssl ? DEFAULT_TLS_PORT : DEFAULT_PORT),
          ssl: Boolean(form.ssl),
          trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
          caFile: form.ssl ? String(form.caFile || '').trim() : '',
          showIndexViews: form.showIndexViews !== false,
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

      // Asks the main half what the server is (version, build, nodes,
      // shards per node, tablets) and shows it in one line.
      const askInfo = async (prefix) => {
        if (!ipc) return;
        setAsking(true);
        try {
          const answer = await ipc.invoke(INFO_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: prefix ? 'success' : 'error', text: `${prefix || ''}Server info: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({ severity: answer.info.scylla ? 'success' : 'warning', text: `${prefix || ''}${answer.info.summary}` });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Server info: ${(error && error.message) || error}` });
        } finally {
          setAsking(false);
        }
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
                text: answer.items.length ? `Found: ${answer.items.join(', ')}` : 'None found',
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
          listing ? 'Listing...' : 'List keyspaces',
        );
      }

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'ScyllaDB Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'One or more contact points, separated by commas' }),
          renderField({ name: 'port', label: 'Port', helperText: 'The CQL port: 9042, or 9142 for TLS (ScyllaDB Cloud)' }),
          AUTH_OPTIONS.length > 1 &&
            h(
              Mui.TextField,
              { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
              ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
            ),
          ...authFields.map(renderField),
          ...MAIN_FIELDS.map(renderField),
          !LIST_TARGET && listButton(),
          checkbox('ssl', 'Use TLS'),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          form.ssl &&
            renderField({
              name: 'caFile',
              label: 'CA certificate file',
              helperText: 'Optional: path to a PEM file with the CA that signed the server certificate',
            }),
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
          h(Mui.Alert, { key: 'driver-note', severity: 'info' }, 'Studio connects over the CQL native protocol with the DataStax Node.js driver, bundled in the extension. Queries are CQL; Stop stops reading rows, as CQL cannot cancel a request the server already has. There is no maintained dbt adapter for ScyllaDB, so this connection has no dbt profile.'),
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
          h(
            Mui.Button,
            {
              key: 'info',
              type: 'button',
              variant: 'outlined',
              onClick: () => askInfo(''),
              disabled: !ipc || asking || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            asking ? 'Asking...' : 'Server info',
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
            accentColor: '#3B2F8F',
            Form: ConnectionForm,
            listDetails: (conn) =>
              `${conn.host}:${conn.port || (conn.ssl ? DEFAULT_TLS_PORT : DEFAULT_PORT)}${conn.keyspace ? `/${conn.keyspace}` : ''}${conn.ssl ? ' (TLS)' : ''}`,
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
