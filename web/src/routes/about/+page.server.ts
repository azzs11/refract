import libraries from "../../wasm/licences.json";

export const load = () => ({ libraries: libraries.map(({ name, version, licence, url }) => ({ name, version, licence, url })) });
