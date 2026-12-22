// UI half of the Dremio extension: the tile, form and icon of a Dremio
// Software or Dremio Cloud connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.dremio',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'dremio',
      displayName: 'Dremio',
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'dremio',
    };

    // Dremio's logo (the narwhal), cut from the Dremio logo in Apache
    // Superset's set of database logos (github.com/apache/superset), at 256 px.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbDpzcGFjZT0icHJlc2VydmUiIHN0eWxlPSJmaWxsLXJ1bGU6ZXZlbm9kZDtjbGlwLXJ1bGU6ZXZlbm9kZDtzdHJva2UtbGluZWpvaW46cm91bmQ7c3Ryb2tlLW1pdGVybGltaXQ6MS40MTQyMSIgdmlld0JveD0iMCAwIDIwMCAyMDAiPgogIDxwYXRoIGQ9Ik00Ni45MzkgMTI2LjE1Yy01LjkyNCAyLjY4Ny0xNy40NTMgOC43LTE2LjM2IDE1LjIxOCAxLjUwNCA0LjAwNiA2LjE5OS0uMjI4IDcuOTMxLTEuOTE0IDMuNzM2LTMuNTA5IDYuNjk3LTguMzg0IDguNDI5LTEzLjMwNG0zNS4zNi0xNC4zOTdjLTMuOTE4IDEwLjI1MS0xNS4zNTYgMTUuMTI3LTE4LjU0NSAxMy4zOTYtMS41OTYtLjg2Ny4xMzYtNC4xMDEuMTgxLTYuMzMzLTIuMzI0LjkxLTYuMTUyIDIuNTk2LTguNDc2IDMuNTUzIDUuNTYgNC4xNDUgOC40MzEgMTEuMjk5IDguMzg2IDE4LjA4OCAwIDYuOTY5LTIuODcgMTMuMzkzLTguMjQ4IDE3LjgxMyA5LjU2OSAxNC4xNjcgNC42OTYgMjYuMzc2LTguNDc1IDM1Ljg5OWwtLjgyMS41NDctLjI3NC0uOTU2Yy0xLjk1Ny02Ljc0My00LjQyLTEyLjQzOC05LjA2OC0xNy44MTUtMi4zMjQtMi42ODctNC45NjgtNS4xNDgtNy41NjQtNy42MDgtMy40MTctMy4yMzUtNi42OTctNi41MTMtOS43OTctMTAuMDIxLTEzLjAzMi0xMy44NTEtMTguMTgzLTM3Ljg2LTE2LjQ5NS01Ni40MDMuODY0LTkuNTY3IDMuNzgzLTE4LjcyNCA4LjI0Ny0yNy4xOTkgMy41NTUtNi43NDIgOC4wNjUtMTIuOTM4IDEzLjI2MS0xOC40OTQgMTEuNDgzLTEyLjMwMyAyNi43MDMtMjIuMDA4IDQyLjg4LTI2Ljc5MSAxNC4yMTYtNC4yMzUgMzAuNDgzLTQuOTY1IDQ0LjAxOSAyLjAwNSAyLjE4NyAxLjEzOSA1LjQ2OCAzLjE0MyA3LjI5MSA0LjY0NyAxLjE0MSAxLjA0NyAyLjI3NyAyLjE0MSAzLjM3MiAzLjE4OS4xMzYuMDkxLjI3NC4yMjguMzY1LjM2M2w2My4yOTUtMzIuM2M1LjIzOC0yLjU5NiA5LjE1Ny0yLjU5NiAxMC43NTMtLjcyNyAxLjg2OCAyLjE4Ni0uNzI4IDYuNzQtNC40MTkgOS40M2wtNTQuMjI4IDM5LjM2MmMuOTU2IDMuMTQzLS42MzggNy42OTktMy4wMDkgMTAuMzg3IDcuMjQ4IDIuNTA1Ljg2NyAxMy4xMi0yLjMyMyAxNi45MDMtOS4wNjggMTAuNzUyLTI1LjcgMTkuMTgtNDAuNTA5IDI1LjMzLTMuOTY1IDEuNjg2LTYuMjQzIDIuNDE2LTkuNzk5IDMuNzM1IiBzdHlsZT0iZmlsbDojMzkzYzQyIi8+CiAgPHBhdGggZD0iTTEzMS45MjQgNzQuNjI0YzQuMDU2LTUuMTAzIDEuMjMxLTguMDY0LTEuNTk1LTUuMTkzLTUuNTYgNS42OTMtMTMuOTg5IDcuNjUyLTIxLjU5OCA2LjQyMi0xMS4xMjItMS44NjgtMTEuNjE5LTMuNTUzLTkuNzUyLTUuMTk0IDEzLjEyNCA0Ljc4NSAyOC4zODgtMS40NTYgMzQuNzIxLTExLjc5OSAyLjczNS0zLjkxNy02LjQyNC03LjA2MS0xMS44NDUtMTQuMzk2Qzk1LjkyNSA5LjQ3NSAxNC43NjggNDAgNy4wMjEgMTAxLjE4NWMtMi4zNyAxOC40MDQgMi43NzkgMzguNzY4IDE1LjQ1IDUzLjExOSA5LjQ3NiAxMC43NTMgMTkuNzc0IDE1LjIxOSAyNS42MDYgMzIuMTIxIDExLjM0OC05Ljc1IDkuNTctMjAuNzc0IDEuMjc5LTMwLjQzMyAxNC4xNjktNy4zODEgMTIuMTE5LTI2LjU2MyAyLjE0LTMyLjM5My00LjY0NyAxNy4wODQtMjEuMzI3IDI5LjcwNC0yNS4yIDE3LjU4NS0yLjUwNS0xMi4zNDcgMTcuODE5LTIwLjU0NSA1MC4zOTktMzIuODkyIDI3LjI1LTEwLjIwNyA0NC44NC0xOC42MzUgNTUuMjI5LTMzLjY2OCIgc3R5bGU9ImZpbGw6IzU1YmZjZSIvPgogIDxwYXRoIGQ9Ik0xMzEuOTI0IDc0LjYyNGM0LjA1Ni01LjEwMyAxLjIzMS04LjA2NC0xLjU5NS01LjE5My00Ljc4MiA0LjkyLTExLjk4NCA3LjA2Mi0xOC41NDYgNi43NDItMTEuMjEtLjgyLTIwLjE0Mi0zLjAwNi0yOC4zNDMtMi4xNDItMTYuMTMzIDEuNjQtMzEuODUzIDExLjg0NS00MC4yODMgMjAuNDU2LTE0LjIxNyAxNC41OC0yOS44OTMgNDQuODI5LTE0LjA4IDUwLjcwOC0xLjE4NS0uNzMxLTIuMTQyLTIuMDUxLTIuNzgxLTQuMDExLTIuNTA1LTEyLjM0NyAxNy44MTktMjAuNTQ1IDUwLjM5OS0zMi44OTIgMjcuMjUtMTAuMjA3IDQ0Ljg0LTE4LjYzNSA1NS4yMjktMzMuNjY4IiBzdHlsZT0iZmlsbDojZmZmIi8+CiAgPHBhdGggZD0iTTYyLjE1NyA5OC40OTZjOC4zODYgNC4xIDYuNyAxOC40OTYgNS40NyAyMi4wOTggMTUuOTAyLTQuNTEyIDExLjE2NC0yOC4wNjQgMTguNTQ4LTM1LjI2NC05LjI1Mi0uMjc0LTI2LjU3IDkuMDItMjQuMDE4IDEzLjE2NiIgc3R5bGU9ImZpbGw6IzU1YmZjZSIvPgogIDxwYXRoIGQ9Ik04OS4wNDUgNTUuODUzYzIuMjc3LTEuMTg0IDUuMDU4LS4zNjQgNi4yODkgMS45MTUgMS4xODQgMi4yMzIuMzE3IDUuMDEtMS45MTYgNi4yNDEtMi4yMzIgMS4xODQtNS4wNTYuMzYzLTYuMjQzLTEuOTEzLTEuMjI5LTIuMjM0LS4zNjQtNS4wMTIgMS44Ny02LjI0MyIgc3R5bGU9ImZpbGw6IzM5M2M0MiIvPgogIDxwYXRoIGQ9Im0xMjcuNjQxIDU3LjgxMiA2My43OTYtNDQuNDJjMS43NzYtMS4yNzQgNC4xNDgtNC4wMDkgMy4xODktNS4zMy0uOTU1LTEuMzItMy43MzYtLjU5Mi02LjEwNS40NTZsLTY4Ljk5NCAzNy4yNjZjLTIuMjMgNC42NDcgMi4yOCAxNC40NDMgOC4xMTQgMTIuMDI4IiBzdHlsZT0iZmlsbDojNTViZmNlIi8+CiAgPHBhdGggZD0ibTEyMi4wMzYgNDkuMDIgNjYuNjY3LTM5LjIyNWMyLjkxNi0xLjczMiA0LjA1Ni0xLjY4NyA1LjgzLTEuODctMS4wMDEtMS4xMzctMy43MzYtLjQ1NC02LjAxMy41OTJsLTY4Ljk5MiAzNy4yNjdjLTEuNjg0IDMuNTA4LjUwMyAxMC4wMjQgNC4xOTMgMTEuODkyLTEuMzIxLTIuODcxLTIuMTg2LTUuODc3LTEuNjg1LTguNjU2IiBzdHlsZT0iZmlsbDojZmZmIi8+CiAgPHBhdGggZD0iTTIzLjgzNiA2Ni40NjhjMi4xODYtLjM2NCAzLjg3NCAxLjE0IDMuODI4IDMuMzc0IDAgMi4yMy0xLjc3NiA0LjMyOC0zLjk2MyA0LjY5Mi0yLjE0My4zNjItMy44MzEtMS4xNC0zLjc4My0zLjMyNyAwLTIuMjMyIDEuNzc1LTQuMzI4IDMuOTE4LTQuNzM5TTM2Ljc3OCA1Mi4yMDhjMS45MTQtLjMxOCAzLjQxNyAxLjAwMyAzLjM3IDIuOTYzLS4wNDUgMi4wMDUtMS41OTQgMy44MjUtMy41MDggNC4xOTEtMS45MTMuMzItMy40MTgtMS4wMDMtMy4zNzItMi45NjIuMDQ2LTEuOTU4IDEuNTk1LTMuODI4IDMuNTEtNC4xOTJNNzUuOTIxIDMzLjM0OGMxLjk2LjA5MSAzLjE0NCAxLjczMSAyLjY0MyAzLjY0NC0uNDU2IDEuOTE1LTIuNDE1IDMuMzcyLTQuMzI4IDMuMjgtMS45MTgtLjA5LTMuMS0xLjczMi0yLjY0NC0zLjY0NC40NTQtMS45MTQgMi40MTQtMy4zNzIgNC4zMjktMy4yOE04Ny45MDUgMzEuMzg5YzEuNTk1LjM2NCAyLjM2OCAxLjgyMSAxLjczMiAzLjM3LS42MzkgMS41MDMtMi40NjEgMi40NjItNC4wMDkgMi4xNDItMS41OTUtLjM2NC0yLjM3Mi0xLjgyMy0xLjczNC0zLjM3MS42MzgtMS41MDMgMi40Ni0yLjQ2MSA0LjAxMS0yLjE0MU0zNi45MTUgNjEuMTM4YzEuNDEtLjIyOCAyLjU1Mi43NzQgMi41MDUgMi4yMzMgMCAxLjQ1Ny0xLjE4NSAyLjgyNC0yLjU5NyAzLjA1My0xLjQxMi4yNzQtMi41MDYtLjcyOS0yLjUwNi0yLjE4OC4wNDYtMS40NTcgMS4xODQtMi44MjUgMi41OTgtMy4wOThNMTYuNzI3IDc3LjkwM2MxLjQ1OS0uMjcyIDIuNjQ0Ljc3NSAyLjU5OSAyLjI4IDAgMS41NDgtMS4yMyAyLjk2LTIuNjkgMy4yMzMtMS41MDQuMjI4LTIuNjQ0LS43NzQtMi42NDQtMi4yNzcuMDQ4LTEuNTQ5IDEuMjMxLTMuMDA3IDIuNzM1LTMuMjM2TTEzNi4wMjYgMzYuOTAxbC0yLjk2IDEuNTk0Yy4yMjUgNC4zMjggMy43OCA5LjU2OCA2LjMzIDEwLjQzNC0yLjAwNC0zLjA1Mi0zLjgyNS04LjMzOS0zLjM3LTEyLjAyOG0xNS45MDItOC42MS0yLjU5NiAxLjQxMmMuMzE5IDMuODcyIDMuNTA4IDguNTE5IDUuMTAzIDguNzkyLTEuMjMxLTEuODY2LTIuODI1LTcuMDYtMi41MDctMTAuMjA0bTE1LjcyMi04LjUyLTIuMDA2IDEuMDk0Yy0uMDQ1IDIuNTUgMS44MjQgNi4zNzcgMy45MTggNi45MjUtMS4wMDItMS41OTUtMi4yMzItNC44NzYtMS45MTItOC4wMTltMTUuMTI5LTguMTU0LTEuNzMzLjk1NmMuMTM4IDEuNjg2IDIuMDk3IDQuODI5IDMuMTkgNS4zMy0uNDEtMS4yMjktMS42NC0zLjczNC0xLjQ1Ny02LjI4NiIgc3R5bGU9ImZpbGw6IzI1YWJhZCIvPgo8L3N2Zz4K';

    const DEFAULT_PORT = 9047;
    const CLOUD_HOST = 'api.dremio.cloud';

    const EDITION_OPTIONS = [
      { value: 'software', label: 'Dremio Software', defaults: { host: 'localhost', port: DEFAULT_PORT, https: false } },
      { value: 'cloud', label: 'Dremio Cloud', defaults: { host: CLOUD_HOST, port: 443, https: true, authType: 'token' } },
    ];

    const AUTH_OPTIONS = [
      { value: 'password', label: 'User name and password' },
      { value: 'token', label: 'Personal access token' },
    ];

    const authFieldsOf = (authType) =>
      authType === 'token'
        ? [
            { name: 'token', label: 'Personal access token', type: 'password', required: true },
            {
              name: 'username',
              label: 'User',
              helperText: 'Optional: your Dremio user name, for dbt views in your home space (@user)',
            },
          ]
        : [
            { name: 'username', label: 'User', required: true },
            { name: 'password', label: 'Password', type: 'password', required: true },
          ];

    const ADVANCED_FIELDS = [
      {
        name: 'flightPort',
        label: 'Arrow Flight port',
        helperText: 'For the Rosetta CLI (Arrow Flight SQL JDBC), 32010 by default',
      },
      {
        name: 'schemaFilter',
        label: 'Spaces and sources shown in the Data tree',
        helperText: 'Optional: names separated by commas (their folders are included). Empty shows everything.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'dremio',
      name: name || '',
      edition: 'software',
      host: 'localhost',
      port: DEFAULT_PORT,
      https: false,
      trustServerCertificate: false,
      authType: 'password',
      username: '',
      password: '',
      token: '',
      projectId: '',
      context: '',
      objectStorageSource: '$scratch',
      objectStoragePath: '',
      dremioSpace: '@user',
      dremioSpaceFolder: '',
      flightPort: 32010,
      schemaFilter: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-token-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. Secrets of the other sign-in are
    // removed, so an old password is not handed to dbt after a switch to a
    // token. dbname and schema are the space and folder dbt builds views in.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = conn.edition === 'cloud' ? 'token' : conn.authType || 'password';
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'password' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(authType === 'token' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.dremioSpace, schema: conn.dremioSpaceFolder };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for spaces and
    // sources.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const DremioForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'dremio' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [containers, setContainers] = React.useState([]);
      const [listing, setListing] = React.useState(false);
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
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Dremio did not answer SELECT 1.' },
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

      const edition = form.edition === 'cloud' ? 'cloud' : 'software';
      const isCloud = edition === 'cloud';
      const authType = isCloud ? 'token' : form.authType === 'token' ? 'token' : 'password';
      const authFields = authFieldsOf(authType);
      const httpsOn = isCloud || form.https === true;

      const pickEdition = (event) => {
        const option = EDITION_OPTIONS.find((candidate) => candidate.value === event.target.value) || EDITION_OPTIONS[0];
        setStatus(null);
        setForm((previous) => ({ ...previous, edition: option.value, ...option.defaults }));
      };

      const toSave = () => ({
        ...form,
        type: 'dremio',
        edition,
        authType,
        https: httpsOn,
        host: String(form.host || '').trim() || (isCloud ? CLOUD_HOST : ''),
        port: Number(form.port) || (isCloud ? 443 : DEFAULT_PORT),
        trustServerCertificate: Boolean(httpsOn && form.trustServerCertificate),
        username: String(form.username || '').trim(),
        projectId: isCloud ? String(form.projectId || '').trim() : '',
        context: String(form.context || '').trim(),
        objectStorageSource: String(form.objectStorageSource || '').trim(),
        objectStoragePath: String(form.objectStoragePath || '').trim(),
        dremioSpace: String(form.dremioSpace || '').trim(),
        dremioSpaceFolder: String(form.dremioSpaceFolder || '').trim(),
        flightPort: Number(form.flightPort) || 32010,
        // Only the secrets of the chosen sign-in are kept.
        ...(authType === 'password' ? {} : { password: '' }),
        ...(authType === 'token' ? {} : { token: '' }),
      });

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

      // Asks the main half for the spaces, sources and home spaces.
      const listContainers = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('dremio:list-containers', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list spaces and sources: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setContainers(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list spaces and sources: ${(error && error.message) || error}` });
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

      const checkbox = (name, label) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });

      // A text field that also offers what the server listed.
      const choice = (name, label, kinds, helperText) =>
        h(Mui.Autocomplete, {
          key: name,
          freeSolo: true,
          options: containers.filter((item) => kinds.includes(item.kind)).map((item) => item.name),
          inputValue: form[name] == null ? '' : String(form[name]),
          onInputChange: (_event, value) => change(name, value || ''),
          renderInput: (params) => h(Mui.TextField, { ...params, label, size: 'small', helperText }),
        });

      const reachable =
        Boolean(String(form.host || '').trim() || isCloud) &&
        (!isCloud || Boolean(String(form.projectId || '').trim())) &&
        authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Dremio Connection',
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
          h(
            Mui.TextField,
            { key: 'edition', select: true, label: 'Dremio', value: edition, onChange: pickEdition, size: 'small' },
            ...EDITION_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          isCloud
            ? renderField({
                name: 'host',
                label: 'API host',
                required: true,
                helperText: 'api.dremio.cloud (US) or api.eu.dremio.cloud (Europe)',
              })
            : renderField({ name: 'host', label: 'Host', required: true, helperText: 'Without http://' }),
          !isCloud && renderField({ name: 'port', label: 'Port', helperText: 'The REST API and web UI port, 9047 by default' }),
          isCloud &&
            renderField({
              name: 'projectId',
              label: 'Project ID',
              required: true,
              helperText: 'Project Settings > General in Dremio Cloud',
            }),
          !isCloud && checkbox('https', 'Use HTTPS'),
          httpsOn && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          !isCloud &&
            h(
              Mui.TextField,
              { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
              ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
            ),
          ...authFields.map(renderField),
          h(
            Mui.Box,
            { key: 'context-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(
              Mui.Box,
              { sx: { flex: 1 } },
              choice(
                'context',
                'Default context',
                ['space', 'source', 'home', 'folder'],
                'Optional: the space, source or folder unqualified names are looked up in (demo, "my source".folder)',
              ),
            ),
            h(
              Mui.Button,
              {
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listContainers,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List spaces and sources',
            ),
          ),
          h(Mui.Typography, { key: 'dbt-title', variant: 'subtitle2', sx: { mt: 1 } }, 'Where dbt builds models'),
          choice('objectStorageSource', 'Object storage source (tables)', ['source'], '$scratch by default; a writable source (S3, NAS, Iceberg catalog)'),
          renderField({
            name: 'objectStoragePath',
            label: 'Object storage path',
            helperText: 'Optional: folder in that source, dotted (empty: the source itself)',
          }),
          choice('dremioSpace', 'Space (views)', ['space', 'home'], '@user (your home space) by default'),
          renderField({
            name: 'dremioSpaceFolder',
            label: 'Space folder',
            helperText: 'Optional: folder in that space, dotted (empty: the space itself)',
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
            'Studio connects on its own over the REST API. dbt also needs the dbt-dremio adapter (Settings > dbt Core).',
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
            accentColor: '#31B48D',
            Form: DremioForm,
            listDetails: (conn) =>
              conn.edition === 'cloud'
                ? `Dremio Cloud ${conn.projectId || ''}${conn.context ? ` / ${conn.context}` : ''}`
                : `${conn.host}:${conn.port || DEFAULT_PORT}${conn.context ? ` / ${conn.context}` : ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name, password and token come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return String(conn.dremioSpace || '');
              if (field === 'schema') return String(conn.dremioSpaceFolder || '');
              return '';
            },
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
