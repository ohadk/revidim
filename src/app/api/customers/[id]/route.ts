import { getCustomerFull } from '../../../../lib/customers';

/** GET /api/customers/:customerNumber — customer + policies (with endorsements) + life policies + claims + notes + documents + communications */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getCustomerFull(Number(id));
  if (!data) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json(data);
}
