import { test, expect, Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const FP_URL = 'http://localhost:3002';
const FE_URL = 'http://localhost:4200';
const BE_URL = 'http://localhost:8081';

const EVIDENCE_DIR = path.join(process.cwd(), 'evidencia-135');

async function snap(page: Page, name: string) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(EVIDENCE_DIR, `${name}.png`),
    fullPage: true,
  });
}

async function loginFE(page: Page, email: string, password: string) {
  await page.goto(`${FE_URL}/login`);
  await page.getByPlaceholder(/usuario/i).fill(email);
  await page.getByPlaceholder(/contraseña/i).fill(password);
  await page.getByRole('button', { name: /iniciar sesión/i }).click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15000 });
}

test.describe.serial('Feature #135 — Ciclo E2E Completo (FP + FE + BE)', () => {
  test.beforeAll(async ({ request }) => {
    try {
      const res = await request.get(`${FP_URL}/ser-profesor`, { timeout: 2000 });
      if (!res.ok()) {
        test.skip(true, `Frontend Público no disponible en ${FP_URL} (status ${res.status()})`);
      }
    } catch {
      test.skip(true, `Frontend Público no disponible en ${FP_URL}`);
    }
  });
  test('01. FP: Acceso a /ser-profesor y opciones de ingreso', async ({ page }) => {
    const res = await page.goto(`${FP_URL}/ser-profesor`, { waitUntil: 'networkidle' });
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByText(/postulate como docente/i)).toBeVisible();
    await expect(page.getByText(/ya tengo cuenta en cursala/i)).toBeVisible();
    await expect(page.getByText(/soy nuevo en cursala/i)).toBeVisible();
    await snap(page, '01-fp-ser-profesor');
  });

  test('02. FE Admin: Rechaza curso "Prueba" con motivo', async ({ page }) => {
    await loginFE(page, 'admin@dev.local', 'Admin1234!');
    await page.goto(`${FE_URL}/admin/courses`, { waitUntil: 'networkidle' });

    const pruebaRow = page
      .locator('tr')
      .filter({ hasText: 'Prueba' })
      .filter({ hasNotText: 'Curso Master' })
      .first();
    await expect(pruebaRow).toBeVisible();

    const reviewBtn = pruebaRow.getByRole('button', { name: /revisar/i });
    await expect(reviewBtn).toBeEnabled();
    await reviewBtn.click();

    await expect(page.getByText(/revisar solicitud de curso/i)).toBeVisible();
    await page
      .getByPlaceholder(/indicá observaciones o motivos de rechazo/i)
      .fill('Falta ampliar descripción del módulo 1 (Rechazo E2E)');

    const rejectPromise = page.waitForResponse(
      (res) => res.url().includes('/review') && res.request().method() === 'PATCH',
      { timeout: 10000 }
    );
    await page.getByRole('button', { name: /^rechazar$/i }).click();
    const rejectRes = await rejectPromise;
    expect(rejectRes.status()).toBe(200);

    await page.waitForTimeout(800);
    await snap(page, '02-fe-admin-rechazado');
  });

  test('03. FE Profesor: Verifica desbloqueo, checklist TC-10 y reenvía a revisión', async ({ page }) => {
    await loginFE(page, 'profesor@dev.local', 'Profesor1234!');
    await page.goto(`${FE_URL}/profesor/courses`, { waitUntil: 'networkidle' });
    await snap(page, '03-fe-profesor-desbloqueado');

    const requestBtn = page.getByRole('button', { name: /solicitar aprobación/i }).first();
    await expect(requestBtn).toBeVisible();

    const classesPromise = page.waitForResponse(
      (res) => res.url().includes('/classes') && res.request().method() === 'GET',
      { timeout: 10000 }
    );
    await requestBtn.click();
    const classesRes = await classesPromise;
    expect(classesRes.status()).toBe(200);

    await expect(page.getByText(/solicitar aprobación de curso/i)).toBeVisible();
    const submitBtn = page.getByRole('button', { name: /enviar a revisión/i });
    await expect(submitBtn).toBeEnabled();
    await snap(page, '04-fe-profesor-checklist-tc10');

    await page.locator('textarea').first().fill('Corregido según observaciones (Reenvío E2E)');

    const submitPromise = page.waitForResponse(
      (res) => res.url().includes('/request-review') && res.request().method() === 'POST',
      { timeout: 10000 }
    );
    await submitBtn.click();
    const submitRes = await submitPromise;
    expect(submitRes.status()).toBe(200);

    await page.waitForTimeout(800);
    await snap(page, '05-fe-profesor-reenviado');
  });

  test('04. FE Admin: Verifica nota reenviada y aprueba/publica el curso', async ({ page }) => {
    await loginFE(page, 'admin@dev.local', 'Admin1234!');
    await page.goto(`${FE_URL}/admin/courses`, { waitUntil: 'networkidle' });

    const pruebaRow = page
      .locator('tr')
      .filter({ hasText: 'Prueba' })
      .filter({ hasNotText: 'Curso Master' })
      .first();
    await expect(pruebaRow).toBeVisible();

    await pruebaRow.getByRole('button', { name: /revisar/i }).click();
    await expect(page.getByText(/corregido según observaciones/i)).toBeVisible();
    await snap(page, '06-fe-admin-modal-reenvio');

    const approvePromise = page.waitForResponse(
      (res) => res.url().includes('/review') && res.request().method() === 'PATCH',
      { timeout: 10000 }
    );
    await page.getByRole('button', { name: /aprobar y publicar/i }).click();
    const approveRes = await approvePromise;
    expect(approveRes.status()).toBe(200);

    await page.waitForTimeout(800);
    await snap(page, '07-fe-admin-aprobado');
  });

  test('05. BE Seguridad: Un profesor no puede autoaprobarse vía API', async ({ request }) => {
    const loginRes = await request.post(`${BE_URL}/api/v1/login`, {
      data: { username: 'profesor@dev.local', password: 'Profesor1234!' },
    });

    if (loginRes.status() === 200) {
      const body = await loginRes.json();
      const token = body?.token || body?.data?.token;
      expect(token).toBeTruthy();

      const reviewRes = await request.patch(`${BE_URL}/api/v1/courses/6a1f2e403b275c2480b07aca/review`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { action: 'APPROVE', notes: 'Intento no autorizado' },
      });
      expect([401, 403]).toContain(reviewRes.status());
    }
  });
});