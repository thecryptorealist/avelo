use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint,
    entrypoint::ProgramResult,
    program_error::ProgramError::InvalidArgument as Bad,
    pubkey::Pubkey,
    rent::Rent,
    sysvar::Sysvar,
};
entrypoint!(process);
// owner, operator, daily limit, per transfer, UTC day, spent, sequence, 32 recipients
const SIZE: usize = 104 + 32 * 32;
fn number(d: &[u8], i: usize) -> u64 {
    u64::from_le_bytes(d[i..i + 8].try_into().unwrap())
}
fn put(d: &mut [u8], i: usize, n: u64) {
    d[i..i + 8].copy_from_slice(&n.to_le_bytes())
}
fn process(id: &Pubkey, accounts: &[AccountInfo], ix: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let actor = next_account_info(it)?;
    let vault = next_account_info(it)?;
    if !actor.is_signer
        || vault.owner != id
        || !vault.is_writable
        || vault.data_len() != SIZE
        || actor.key == vault.key
    {
        return Err(Bad);
    }
    let mut d = vault.try_borrow_mut_data()?;
    if ix == [0] && vault.is_signer && d.iter().all(|x| *x == 0) {
        d[..32].copy_from_slice(actor.key.as_ref());
        return Ok(());
    }
    let owner = &d[..32] == actor.key.as_ref();
    if d[..32] == [0; 32] {
        return Err(Bad);
    }
    match ix.first() {
        Some(1) if owner && ix.len() == 49 && number(ix, 41) <= number(ix, 33) => {
            d[32..80].copy_from_slice(&ix[1..])
        }
        Some(2) if owner && ix.len() == 34 && ix[1..33] != [0; 32] && ix[33] <= 1 => {
            let key = &ix[1..33];
            let mut slots = d[104..].chunks_exact_mut(32);
            if let Some(s) = slots.find(|s| *s == key) {
                if ix[33] == 0 {
                    s.fill(0)
                }
            } else if ix[33] == 1 {
                d[104..]
                    .chunks_exact_mut(32)
                    .find(|s| **s == [0; 32])
                    .ok_or(Bad)?
                    .copy_from_slice(key)
            }
        }
        Some(3) | Some(4) if ix.len() >= 9 => {
            let amount = number(ix, 1);
            let to = if ix[0] == 3 {
                let recipient = next_account_info(it)?;
                if ix.len() != 17
                    || actor.key.as_ref() != &d[32..64]
                    || recipient.key == &Pubkey::default()
                    || !d[104..]
                        .chunks_exact(32)
                        .any(|s| s == recipient.key.as_ref())
                {
                    return Err(Bad);
                }
                charge(
                    &mut d,
                    amount,
                    number(ix, 9),
                    Clock::get()?.unix_timestamp as u64 / 86400,
                )?;
                recipient
            } else {
                if !owner || ix.len() != 9 {
                    return Err(Bad);
                }
                actor
            };
            if amount == 0 || to.key == vault.key || !to.is_writable {
                return Err(Bad);
            }
            let remaining = vault.lamports().checked_sub(amount).ok_or(Bad)?;
            if remaining < Rent::get()?.minimum_balance(SIZE) {
                return Err(Bad);
            }
            let total = to.lamports().checked_add(amount).ok_or(Bad)?;
            **vault.try_borrow_mut_lamports()? = remaining;
            **to.try_borrow_mut_lamports()? = total;
        }
        _ => return Err(Bad),
    }
    Ok(())
}
fn charge(d: &mut [u8], amount: u64, seq: u64, day: u64) -> ProgramResult {
    let spent = if day == number(d, 80) {
        number(d, 88)
    } else {
        0
    };
    let total = spent.checked_add(amount).ok_or(Bad)?;
    if seq != number(d, 96) || amount == 0 || amount > number(d, 72) || total > number(d, 64) {
        return Err(Bad);
    }
    put(d, 96, seq.checked_add(1).ok_or(Bad)?);
    put(d, 80, day);
    put(d, 88, total);
    Ok(())
}
#[test]
fn limits_and_replay() {
    let mut d = [0; SIZE];
    put(&mut d, 64, 10);
    put(&mut d, 72, 6);
    assert!(charge(&mut d, 7, 0, 1).is_err());
    charge(&mut d, 6, 0, 1).unwrap();
    assert!(charge(&mut d, 1, 0, 1).is_err());
    assert!(charge(&mut d, 5, 1, 1).is_err());
    charge(&mut d, 5, 1, 2).unwrap();
}

#[test]
fn only_owner_can_change_policy_or_recipients() {
    let program = Pubkey::new_unique();
    let owner = Pubkey::new_unique();
    let other = Pubkey::new_unique();
    let address = Pubkey::new_unique();
    let mut balance = 0;
    let mut fees = 0;
    let mut data = [0u8; SIZE];
    let vault = AccountInfo::new(
        &address,
        true,
        true,
        &mut balance,
        &mut data,
        &program,
        false,
        0,
    );
    let mut actor = AccountInfo::new(&owner, true, true, &mut fees, &mut [], &program, false, 0);
    let apply = |actor, ix: &[u8]| process(&program, &[actor, vault.clone()], ix);
    apply(actor.clone(), &[0]).unwrap();
    assert!(apply(actor.clone(), &[0]).is_err());
    let mut policy = [0; 49];
    policy[0] = 1;
    policy[1..33].copy_from_slice(other.as_ref());
    put(&mut policy, 33, 12);
    put(&mut policy, 41, 13);
    assert!(apply(actor.clone(), &policy).is_err());
    put(&mut policy, 41, 6);
    apply(actor.clone(), &policy).unwrap();
    let mut allow = [2; 34];
    allow[33] = 1;
    apply(actor.clone(), &allow).unwrap();
    assert_eq!(vault.try_borrow_data().unwrap()[104..136], [2; 32]);
    allow[33] = 0;
    actor.key = &other;
    assert!(apply(actor.clone(), &policy).is_err());
    assert!(apply(actor.clone(), &allow).is_err());
    actor.key = &owner;
    apply(actor.clone(), &allow).unwrap();
    assert_eq!(vault.try_borrow_data().unwrap()[104..136], [0; 32]);
    actor.is_signer = false;
    assert!(apply(actor.clone(), &policy).is_err());
}
