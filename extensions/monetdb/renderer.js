// UI half of the MonetDB extension: the tile, form and icon of a MonetDB
// connection (through monetdbd or mserver5). A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.monetdb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for MonetDB, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'monetdb',
      displayName: 'MonetDB',
      aliases: ['monetdb'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 50000;
    const DEFAULT_USER = 'monetdb';
    const LIST_CHANNEL = 'monetdb:list-schemas';

    // A plain mark drawn for this extension (assets/logo.svg), not MonetDB's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+TW9uZXREQiAoZXh0ZW5zaW9uIG1hcmspPC90aXRsZT48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMkU2QjRGIi8+PHJlY3QgeD0iMjgiIHk9IjkyIiB3aWR0aD0iMTYiIGhlaWdodD0iMTIiIHJ4PSIzIiBmaWxsPSIjZmZmZmZmIiBmaWxsLW9wYWNpdHk9IjAuMyIvPjxyZWN0IHg9IjU2IiB5PSI4NiIgd2lkdGg9IjE2IiBoZWlnaHQ9IjE4IiByeD0iMyIgZmlsbD0iI2ZmZmZmZiIgZmlsbC1vcGFjaXR5PSIwLjMiLz48cmVjdCB4PSI4NCIgeT0iODAiIHdpZHRoPSIxNiIgaGVpZ2h0PSIyNCIgcng9IjMiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4zIi8+PHRleHQgeD0iNjQiIHk9IjcyIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI0OCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+TUQ8L3RleHQ+PC9zdmc+';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The computer monetdbd (or mserver5) runs on. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'The monetdbd port: 50000 by default' },
      { name: 'database', label: 'Database', required: true, helperText: 'Its name on the server, such as demo (monetdb status lists them)' },
      { name: 'username', label: 'User', helperText: 'monetdb by default, the first user of a new database' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'Stored in Studio\'s keystore, never in main.conf' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: the server ends a query that runs longer (sys.setquerytimeout). Empty or 0: none',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'monetdb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      database: 'monetdb',
      username: DEFAULT_USER,
      password: '',
      schema: '',
      showSystemTables: false,
      queryTimeout: '',
    });

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => {
      const seconds = Number(form.queryTimeout);
      return {
        ...form,
        type: 'monetdb',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        username: String(form.username || '').trim() || DEFAULT_USER,
        schema: String(form.schema || '').trim(),
        showSystemTables: Boolean(form.showSystemTables),
        queryTimeout: Number.isInteger(seconds) && seconds > 0 ? seconds : '',
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // value is removed.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // Set by activate: how the form asks the main half for the schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const MonetdbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'monetdb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'MonetDB did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => change(field, event.target.value);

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

      // Asks the main half for the schemas.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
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
        });

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const chosen = String(form.schema || '').trim();

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'MonetDB Connection',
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
          h(
            Mui.Box,
            { key: 'schema-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.TextField, {
              key: 'schema',
              label: 'Schema',
              value: form.schema || '',
              onChange: set('schema'),
              size: 'small',
              sx: { flex: 1 },
              helperText: 'Optional: where unqualified table names are looked up (SET SCHEMA). Empty: the user\'s default schema',
            }),
            h(
              Mui.Button,
              {
                key: 'list-schemas',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          choices.length
            ? h(
                Mui.Box,
                { key: 'schema-chips', sx: { display: 'flex', flexWrap: 'wrap', gap: 1 } },
                ...choices.map((schema) =>
                  h(Mui.Chip, {
                    key: schema,
                    label: schema,
                    size: 'small',
                    color: chosen === schema ? 'primary' : 'default',
                    onClick: () => change('schema', chosen === schema ? '' : schema),
                  }),
                ),
              )
            : null,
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
            ? [
                h(Mui.FormControlLabel, {
                  key: 'showSystemTables',
                  control: h(Mui.Switch, {
                    checked: Boolean(form.showSystemTables),
                    onChange: (event) => change('showSystemTables', event.target.checked),
                  }),
                  label: 'Show system tables in the Data tree',
                }),
                ...ADVANCED_FIELDS.map(renderField),
              ]
            : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to MonetDB itself (its client protocol, MAPI, is built into the extension, nothing to install). Queries are MonetDB SQL. Stop asks the server to stop the running query. There is no dbt adapter for MonetDB, so this connection has no dbt profile.',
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
            accentColor: '#2E6B4F',
            Form: MonetdbForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.database || ''}`,
            // No dbt profile and no Rosetta: nothing is set before a dbt or
            // Rosetta command.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, SERVER_FIELDS, ADVANCED_FIELDS },
    };
  },
);
