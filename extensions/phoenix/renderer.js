// UI half of the Apache Phoenix extension: the tile, form and icon of a Phoenix
// connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.phoenix',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Phoenix, so the connection has no dbt profile.
    const descriptor = {
      type: 'phoenix',
      displayName: 'Apache Phoenix',
      aliases: ['phoenix', 'apache-phoenix', 'phoenix-queryserver'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 8765;

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFwYWNoZSBQaG9lbml4PC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjQzI0MTBDIi8+PHJlY3QgeD0iNiIgeT0iNCIgd2lkdGg9IjEyIiBoZWlnaHQ9IjMiIHJ4PSIxIiBmaWxsPSIjRkZGRkZGIi8+PHJlY3QgeD0iNiIgeT0iOC41IiB3aWR0aD0iMTIiIGhlaWdodD0iMyIgcng9IjEiIGZpbGw9IiNGRkZGRkYiIG9wYWNpdHk9IjAuOCIvPjxyZWN0IHg9IjYiIHk9IjEzIiB3aWR0aD0iMTIiIGhlaWdodD0iMyIgcng9IjEiIGZpbGw9IiNGRkZGRkYiIG9wYWNpdHk9IjAuNiIvPjx0ZXh0IHg9IjEyIiB5PSIyMiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+UFg8L3RleHQ+PC9zdmc+Cg==';

    const AUTH_OPTIONS = [
      { value: 'none', label: 'No sign-in', fields: [] },
      {
        value: 'basic',
        label: 'User name and password',
        fields: [
          { name: 'username', label: 'User', required: true, helperText: 'Sent as HTTP Basic and as the Avatica connection user (for a Query Server behind a proxy or with its own sign-in)' },
          { name: 'password', label: 'Password', type: 'password', required: true },
        ],
      },
    ];

    const authFieldsOf = (authType) => (AUTH_OPTIONS.find((option) => option.value === authType) || AUTH_OPTIONS[0]).fields;
    const authTypeOf = (value) => (AUTH_OPTIONS.some((option) => option.value === value) ? value : 'none');

    const emptyConnection = (name) => ({
      type: 'phoenix',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      basePath: '',
      ssl: false,
      trustServerCertificate: false,
      authType: 'none',
      username: '',
      password: '',
      showSystemTables: false,
    });

    // What is saved: trimmed text, the port as a number, and only the
    // secrets of the chosen sign-in.
    const normalize = (form) => {
      const authType = authTypeOf(form.authType);
      const ssl = Boolean(form.ssl);
      return {
        ...form,
        type: 'phoenix',
        host: String(form.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        basePath: String(form.basePath || '').trim().replace(/^\/+$/, ''),
        showSystemTables: Boolean(form.showSystemTables),
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        authType,
        username: authType === 'basic' ? String(form.username || '').trim() : '',
        password: authType === 'basic' ? String(form.password || '') : '',
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), where the Rosetta CLI reads it,
    // the way Studio's own forms do on save. A sign-in that does not use a
    // secret removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = authTypeOf(conn.authType);
      await put(authType === 'basic' ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'basic' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // Set by activate: how the form asks the main half for the schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const PhoenixForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'phoenix' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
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
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'The Query Server did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
          return next;
        });
      };

      const authType = authTypeOf(form.authType);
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

      // Asks the main half for the schemas and shows them with the server's
      // version.
      const listSchemas = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('phoenix:list-schemas', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            const items = answer.items || [];
            const version = answer.version ? `${answer.version}. ` : '';
            setStatus({
              severity: 'success',
              text: `${version}${items.length ? `Schemas: ${items.join(', ')}` : 'No tables yet outside SYSTEM.'}`,
            });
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

      const checkbox = (name, label, onChange) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange, size: 'small' }),
        });

      const reachable =
        Boolean(String(form.host || '').trim()) && authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Phoenix Connection',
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
          renderField({
            name: 'host',
            label: 'Host',
            required: true,
            helperText: 'The Phoenix Query Server (PQS), not ZooKeeper or an HBase node. Docker: localhost',
          }),
          renderField({ name: 'port', label: 'Port', helperText: 'The Query Server port: 8765' }),
          renderField({ name: 'basePath', label: 'Base path', helperText: 'Empty unless a proxy or phoenix.queryserver.base.path puts the server under a path' }),
          checkbox('ssl', 'Use HTTPS (when the Query Server or its proxy has TLS)', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(
            Mui.Button,
            {
              key: 'list-schemas',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listSchemas,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List schemas',
          ),
          checkbox('showSystemTables', 'Show the SYSTEM tables in the Data tree', toggle('showSystemTables')),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to the Phoenix Query Server over HTTP with Avatica JSON, with no driver to install. The server needs phoenix.queryserver.serialization=JSON. The SQL Editor runs Phoenix SQL (UPSERT to write). There is no maintained dbt adapter for Phoenix, so the connection has no dbt profile.',
          ),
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
            accentColor: '#C2410C',
            Form: PhoenixForm,
            listDetails: (conn) =>
              `${conn.ssl ? 'https' : 'http'}://${conn.host}:${conn.port || DEFAULT_PORT}${conn.basePath ? `/${String(conn.basePath).replace(/^\/+/, '')}` : ''}`,
            // No dbt profile, so no fields to set before dbt runs (the
            // login reaches the Rosetta CLI from the keystore).
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, AUTH_OPTIONS },
    };
  },
);
