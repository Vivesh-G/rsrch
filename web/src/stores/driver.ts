import { createSignal } from 'solid-js';
import { ClientStorageDriver } from '../core/storageDriver';

let singletonDriver: ClientStorageDriver | null = null;
export const [driverReady, setDriverReady] = createSignal(false);

export const getDriver = (): ClientStorageDriver => (singletonDriver ??= new ClientStorageDriver());

export function setDriverForTest(driver: ClientStorageDriver | null): void {
  singletonDriver = driver;
  setDriverReady(false);
}

export async function initDriver(): Promise<ClientStorageDriver> {
  const driver = getDriver();
  await driver.init();
  setDriverReady(true);
  return driver;
}
