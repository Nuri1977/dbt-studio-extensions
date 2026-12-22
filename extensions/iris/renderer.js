// UI half of the InterSystems IRIS extension: the tile, form and icon of an
// IRIS connection. A plain script in AMD shape, written without a build step
// so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.iris',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'iris',
      displayName: 'InterSystems IRIS',
      aliases: ['intersystems-iris', 'intersystems', 'iris-community', 'iris-for-health', 'irisdb'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'top' } },
      lineageDialect: 'generic',
    };

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkludGVyU3lzdGVtcyBJUklTPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjMkUzQThDIi8+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjU1Ij48ZWxsaXBzZSBjeD0iMTIiIGN5PSI1IiByeD0iNiIgcnk9IjIiLz48cGF0aCBkPSJNNiA1djMuNWMwIDEuMSAyLjcgMiA2IDJzNi0uOSA2LTJWNSIvPjwvZz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iOSIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+SVI8L3RleHQ+PC9zdmc+Cg==';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The IRIS server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'The superserver port: 1972 by default (not the web port 52773)' },
      { name: 'username', label: 'User', required: true, helperText: 'An IRIS user, such as _SYSTEM or SuperUser' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'The user’s password' },
    ];

    const emptyConnection = (name) => ({
      type: 'iris',
      host: 'localhost',
      port: 1972,
      namespace: 'USER',
      username: '_SYSTEM',
      password: '',
      schema: 'SQLUser',
      ssl: false,
      trustServerCertificate: false,
      showSystemSchemas: false,
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. dbt's database is the namespace.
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
        const fields = { dbname: conn.namespace, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'iris',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 1972,
      namespace: String(form.namespace || '').trim() || 'USER',
      username: String(form.username || '').trim(),
      schema: String(form.schema || '').trim() || 'SQLUser',
      ssl: Boolean(form.ssl),
      trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
      showSystemSchemas: Boolean(form.showSystemSchemas),
    });

    // Set by activate: how the form asks the main half for pickers.
    let ipc = null;

    // A text field with a "List ..." button that turns it into a picker.
    const PickerRow = ({ field, label, value, onChange, channel, conn, disabled, helperText, setStatus }) => {
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const list = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(channel, conn);
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list ${label.toLowerCase()}s: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list ${label.toLowerCase()}s: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };
      const options = choices.includes(value) || !value ? choices : [value, ...choices];
      const input = options.length
        ? h(
            Mui.TextField,
            { key: field, select: true, label, value: value || '', onChange, size: 'small', required: true, sx: { flex: 1 }, helperText },
            ...options.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
          )
        : h(Mui.TextField, { key: field, label, value: value || '', onChange, size: 'small', required: true, sx: { flex: 1 }, helperText });
      return h(
        Mui.Box,
        { sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
        input,
        h(
          Mui.Button,
          {
            key: `list-${field}`,
            type: 'button',
            size: 'small',
            variant: 'outlined',
            onClick: list,
            disabled: !ipc || listing || disabled,
            sx: { mt: 0.5, whiteSpace: 'nowrap' },
          },
          listing ? 'Listing...' : `List ${label.toLowerCase()}s`,
        ),
      );
    };

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const IrisForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'iris' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [isStoring, setIsStoring] = React.useState(false);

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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'IRIS did not answer.' }),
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

      const toSave = () => normalize(form);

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

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'InterSystems IRIS Connection',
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
          h(PickerRow, {
            key: 'namespace-row',
            field: 'namespace',
            label: 'Namespace',
            value: form.namespace,
            onChange: set('namespace'),
            channel: 'iris:list-namespaces',
            conn: toSave(),
            disabled: !required,
            helperText: 'Where the tables live, such as USER. dbt’s database',
            setStatus,
          }),
          h(PickerRow, {
            key: 'schema-row',
            field: 'schema',
            label: 'Schema',
            value: form.schema,
            onChange: set('schema'),
            channel: 'iris:list-schemas',
            conn: toSave(),
            disabled: !required,
            helperText: 'dbt builds models here. SQLUser is where unqualified names go',
            setStatus,
          }),
          h(Mui.FormControlLabel, {
            key: 'ssl',
            label: 'Use TLS (when the superserver requires it)',
            control: h(Mui.Checkbox, { checked: Boolean(form.ssl), onChange: toggle('ssl'), size: 'small' }),
          }),
          form.ssl &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          h(Mui.FormControlLabel, {
            key: 'showSystemSchemas',
            label: 'Show system schemas (%Library, Ens..., INFORMATION_SCHEMA) in the Data tree',
            control: h(Mui.Checkbox, { checked: Boolean(form.showSystemSchemas), onChange: toggle('showSystemSchemas'), size: 'small' }),
          }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own, to the superserver port, with a driver inside the extension. dbt also needs the dbt-iris adapter (Settings > dbt Core).',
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
            accentColor: '#2E3A8C',
            Form: IrisForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 1972}/${conn.namespace || 'USER'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.namespace || 'USER';
              if (field === 'schema') return conn.schema || 'SQLUser';
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize },
    };
  },
);
