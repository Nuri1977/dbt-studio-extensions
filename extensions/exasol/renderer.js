// UI half of the Exasol extension: the tile, form and icon of an Exasol
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.exasol',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'exasol',
      displayName: 'Exasol',
      aliases: ['exa'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
      lineageDialect: 'exasol',
    };

    // Exasol's logo (the Exasol wordmark; Exasol has no separate mark), from
    // Apache Superset's set of database logos (github.com/apache/superset),
    // padded to a 256 px square.
    const icon = 'data:image/png;base64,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';

    const DEFAULT_PORT = 8563;

    const SERVER_FIELDS = [
      {
        name: 'host',
        label: 'Host',
        required: true,
        helperText: 'A database node or the cluster address. Local docker-db container: localhost',
      },
      { name: 'port', label: 'Port', helperText: '8563 by default' },
      { name: 'username', label: 'User', required: true, helperText: 'sys on a new docker-db container' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'exasol for sys on a new docker-db container' },
    ];

    const emptyConnection = (name) => ({
      type: 'exasol',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      username: 'sys',
      password: '',
      schema: '',
      encryption: true,
      verifyCertificate: false,
      fingerprint: '',
      schemaFilter: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. Exasol has one database, so only
    // the schema is stored.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ExasolForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'exasol' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [schemas, setSchemas] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);
      const [advanced, setAdvanced] = React.useState(() =>
        Boolean(saved && (saved.fingerprint || saved.schemaFilter)),
      );

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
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
              : { severity: 'error', text: 'Exasol did not answer.' },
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
        setForm((previous) => ({ ...previous, [field]: checked }));
      };

      const toSave = () => {
        const encryption = form.encryption !== false;
        return {
          ...form,
          type: 'exasol',
          host: String(form.host || '').trim(),
          port: Number(form.port) || DEFAULT_PORT,
          username: String(form.username || '').trim(),
          schema: String(form.schema || '').trim(),
          encryption,
          verifyCertificate: Boolean(encryption && form.verifyCertificate),
          fingerprint: encryption ? String(form.fingerprint || '').trim() : '',
          schemaFilter: String(form.schemaFilter || '').trim(),
        };
      };

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the schemas the user can see.
      const listSchemas = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('exasol:list-schemas', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setSchemas(answer.items);
            if (!answer.items.length) {
              setStatus({ severity: 'info', text: 'No schemas yet. Type a name: dbt creates the schema on its first run.' });
            }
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

      // The picker needs the server and the login, not yet a schema.
      const reachable = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const required = reachable && Boolean(String(form.schema || '').trim());
      const schemaChoices = schemas.includes(form.schema) || !form.schema ? schemas : [form.schema, ...schemas];
      const schemaHelp = 'Queries start here and dbt builds models here (created on the first dbt run)';
      const encryption = form.encryption !== false;

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Exasol Connection',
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
            schemaChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'schema',
                    select: true,
                    label: 'Schema',
                    value: form.schema || '',
                    onChange: set('schema'),
                    size: 'small',
                    required: true,
                    sx: { flex: 1 },
                    helperText: schemaHelp,
                  },
                  ...schemaChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'schema',
                  label: 'Schema',
                  value: form.schema || '',
                  onChange: set('schema'),
                  size: 'small',
                  required: true,
                  sx: { flex: 1 },
                  helperText: schemaHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-schemas',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listSchemas,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'encryption',
            label: 'Encrypt the connection (TLS)',
            control: h(Mui.Checkbox, { checked: encryption, onChange: toggle('encryption'), size: 'small' }),
          }),
          encryption &&
            h(Mui.FormControlLabel, {
              key: 'verifyCertificate',
              label: 'Verify the server certificate (off for a self-signed certificate)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.verifyCertificate),
                onChange: toggle('verifyCertificate'),
                size: 'small',
              }),
            }),
          h(Mui.FormControlLabel, {
            key: 'advanced',
            label: 'Advanced settings',
            control: h(Mui.Switch, {
              checked: advanced,
              onChange: (event) => setAdvanced(event.target.checked),
              size: 'small',
            }),
          }),
          advanced &&
            encryption &&
            h(Mui.TextField, {
              key: 'fingerprint',
              label: 'Certificate fingerprint',
              value: form.fingerprint || '',
              onChange: set('fingerprint'),
              size: 'small',
              helperText:
                "The SHA-256 fingerprint of the server's certificate (64 hex characters). Accepts that certificate even when it is self-signed, as host/<fingerprint> does in Exasol's drivers",
            }),
          advanced &&
            h(Mui.TextField, {
              key: 'schemaFilter',
              label: 'Schemas in the Data tree',
              value: form.schemaFilter || '',
              onChange: set('schemaFilter'),
              size: 'small',
              helperText: 'Comma-separated schema names; empty shows every schema you can see',
            }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own. dbt also needs the dbt-exasol adapter (Settings > dbt Core).',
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
            accentColor: '#0B3446',
            Form: ExasolForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.schema || ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['schema'],
            envFieldValue: (conn, field) => (field === 'schema' ? (conn.schema == null ? '' : String(conn.schema)) : ''),
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection },
    };
  },
);
