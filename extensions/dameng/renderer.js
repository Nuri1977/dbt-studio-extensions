// UI half of the Dameng DM8 extension: the tile, form and icon of a Dameng
// DM8 connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.dameng',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. The only dbt adapter for DM8 needs dbt
    // Core 1.4, so the connection has no dbt profile.
    const descriptor = {
      type: 'dameng',
      displayName: 'Dameng DM8',
      aliases: ['dameng', 'dm8', 'dm', 'dmdb', 'dameng-dm8'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
    };

    const DEFAULT_PORT = 5236;
    const DEFAULT_USER = 'SYSDBA';
    const LIST_CHANNEL = 'dameng:list-schemas';

    // A plain mark drawn for this extension (assets/logo.svg), not Dameng's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+RGFtZW5nIERNOCAoZXh0ZW5zaW9uIG1hcmspPC90aXRsZT48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjQjMyNjFFIi8+PHJlY3QgeD0iMjQiIHk9IjkyIiB3aWR0aD0iODAiIGhlaWdodD0iOCIgcng9IjQiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4zIi8+PHRleHQgeD0iNjQiIHk9Ijc4IiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI0OCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+RE08L3RleHQ+PC9zdmc+Cg==';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The DM8 server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'Its port (PORT_NUM in dm.ini): 5236 by default' },
      { name: 'username', label: 'User', helperText: 'A DM8 user, such as SYSDBA (user names are upper case)' },
      { name: 'password', label: 'Password', type: 'password' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'driverJar',
        label: 'JDBC driver jar',
        required: true,
        helperText:
          'Required: the full path of the Dameng JDBC driver, DmJdbcDriver18.jar from the drivers/jdbc folder of a DM8 installation, or DmJdbcDriver18-<version>.jar from Maven Central (repo1.maven.org/maven2/com/dameng/DmJdbcDriver18/, such as 8.1.3.140). Not included because its licence is unclear',
      },
      {
        name: 'javaPath',
        label: 'Java executable',
        helperText: 'Optional: a java program or a JDK/JRE folder (Java 11 or later). Empty: JAVA_HOME, then java on PATH',
      },
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: a statement that runs longer is cancelled on the server. Empty or 0: none',
      },
      {
        name: 'properties',
        label: 'Connection properties',
        helperText: 'Optional: KEY=VALUE pairs separated by ;, given to the Dameng JDBC driver, such as compatibleMode=oracle;socketTimeout=0',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'dameng',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      username: DEFAULT_USER,
      password: '',
      schema: '',
      onlySchema: false,
      driverJar: '',
      javaPath: '',
      queryTimeout: '',
      properties: '',
    });

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => {
      const seconds = Number(form.queryTimeout);
      return {
        ...form,
        type: 'dameng',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        username: String(form.username || '').trim(),
        schema: String(form.schema || '').trim(),
        onlySchema: form.onlySchema === true && Boolean(String(form.schema || '').trim()),
        driverJar: String(form.driverJar || '').trim(),
        javaPath: String(form.javaPath || '').trim(),
        queryTimeout: Number.isInteger(seconds) && seconds > 0 ? seconds : '',
        properties: String(form.properties || '').trim(),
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

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const DamengForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'dameng' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      // Open while the driver jar is not set yet: it is required.
      const [showAdvanced, setShowAdvanced] = React.useState(() => !String((saved && saved.driverJar) || '').trim());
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'DM8 did not answer.' }),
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

      // Asks the main half for the schemas the user can see.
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

      const ready = String(form.host || '').trim() && String(form.driverJar || '').trim();
      const current = form.schema || '';
      const pickerChoices = choices.includes(current) || !current ? ['', ...choices] : ['', current, ...choices];
      const pickerHelp = 'Optional: the schema unqualified names mean, such as DEMO. Empty: the user\'s own schema. "List schemas" reads them from the server';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Dameng DM8 Connection',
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
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'schema',
                    select: true,
                    label: 'Schema',
                    value: current,
                    onChange: set('schema'),
                    size: 'small',
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item || '(none)', value: item }, item || "(the user's own)")),
                )
              : h(Mui.TextField, {
                  key: 'schema',
                  label: 'Schema',
                  value: current,
                  onChange: set('schema'),
                  size: 'small',
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-schemas',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !ready,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'onlySchema',
            label: 'Show only this schema in the Data tree',
            disabled: !String(form.schema || '').trim(),
            control: h(Mui.Checkbox, { checked: form.onlySchema === true, onChange: set('onlySchema'), size: 'small' }),
          }),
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
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'DM8 speaks its own protocol, so Studio runs a small helper (inside the extension) with the Dameng JDBC driver on your Java 11 or later. Point "JDBC driver jar" under Advanced settings to DmJdbcDriver18.jar (in drivers/jdbc of a DM8 installation, or com.dameng:DmJdbcDriver18 on Maven Central): the extension does not include it because its licence is unclear. Queries are DM SQL (close to Oracle SQL): unquoted names are upper case, LIMIT n, TOP n and ROWNUM all work. Stop cancels the running statement on the server. This connection has no dbt profile: the only dbt adapter for DM8 needs an old dbt Core (1.4).',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !ready,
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
            accentColor: '#B3261E',
            Form: DamengForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}${conn.schema ? `/${conn.schema}` : ''}`,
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
