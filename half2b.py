import pathlib

p = pathlib.Path('src/store.ts')
s = p.read_text()
missing = []

tpl = [
 ("`تم. ${value} ج.م اتسجلوا في الخزينة، والرصيد بقى ${cashBalance({ ...ops.cash, entries: [{ id: 'tmp', at: Date.now(), kind, amount: value, note: '', by: '' }, ...ops.cash.entries] })} ج.م.`",
  "say('store.cash.added', 'تم. {amount} اتسجلوا في الخزينة، والرصيد بقى {balance}.', { amount: moneyText(value), balance: moneyText(cashBalance({ ...ops.cash, entries: [{ id: 'tmp', at: Date.now(), kind, amount: value, note: '', by: '' }, ...ops.cash.entries] })) })"),
 ("`تم. سلفة ${value} ج.م لـ${staff.name}. الباقي من الشهر ده ${money(staff.salary - advancesInMonth(people, staffId, month))} ج.م.`",
  "say('store.staff.advance', 'تم. سلفة {value} لـ{name}. الباقي من الشهر ده {left}.', { value: moneyText(value), name: staff.name, left: moneyText(staff.salary - advancesInMonth(people, staffId, month)) })"),
 ("`مفيش متبقي لـ${staff.name} في الشهر ده. الراتب ${staff.salary} ج.م والسلف والمدفوع اتخصموا.`",
  "say('store.err.nothing_left', 'مفيش متبقي لـ{name} في الشهر ده. الراتب {salary} والسلف والمدفوع اتخصموا.', { name: staff.name, salary: moneyText(staff.salary) })"),
 ("`تم. ${net} ج.م اتدفعوا لـ${staff.name} واتسجلوا في الخزينة.`",
  "say('store.staff.paid', 'تم. {value} اتدفعوا لـ{name} واتسجلوا في الخزينة.', { value: moneyText(net), name: staff.name })"),
 ("`اتسجل خصم ${value} ج.م على ${staff.name}. المتبقي في الشهر ${left} ج.م. الخصم مش بيطلع فلوس من الخزينة، بيقلل المتبقي بس.`",
  "say('store.staff.deduction', 'اتسجل خصم {value} على {name}. المتبقي في الشهر {left}. الخصم مش بيطلع فلوس من الخزينة، بيقلل المتبقي بس.', { value: moneyText(value), name: staff.name, left: moneyText(left) })"),
 ("`تم تعديل حضور ${staff.name.split(' ')[0]} يوم ${day}.`",
  "say('store.punch.edited', 'تم تعديل حضور {name} يوم {day}.', { name: staff.name.split(' ')[0], day })"),
 ("`تم. ${item.name} اتضاف بكمية ${qty} وتكلفة ${cost} ج.م.`",
  "say('store.item.added', 'تم. {name} اتضاف بكمية {qty} وتكلفة {cost}.', { name: item.name, qty: num(qty), cost: moneyText(cost) })"),
 ("`تم. ${count} × ${item.name} اتضافوا للمخزون، و${total} ج.م خرجوا من الخزينة. الكمية بقت ${item.qty + count}.`",
  "say('store.item.bought', 'تم. {count} × {name} اتضافوا للمخزون، و{total} خرجوا من الخزينة. الكمية بقت {left}.', { count: num(count), name: item.name, total: moneyText(total), left: num(item.qty + count) })"),
 ("`تم. ${count} من ${item.name} خرجوا من المخزون (${move.r}). الباقي ${item.qty - count}.`",
  "say('store.item.taken', 'تم. {count} من {name} خرجوا من المخزون ({reason}). الباقي {left}.', { count: num(count), name: item.name, reason: move.r, left: num(item.qty - count) })"),
]
for old, new in tpl:
    if old not in s:
        missing.append(old[:60]); continue
    s = s.replace(old, new)

# clock() for the punch time: same text the attendance screen shows
if "    openShift as currentShift," in s:
    s = s.replace("    openShift as currentShift,", "    clock,\n    openShift as currentShift,", 1)

p.write_text(s)
print('missing:', missing)
