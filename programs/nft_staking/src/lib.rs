use anchor_lang::prelude::*;
use anchor_spl::{
    token::{Mint, Token, TokenAccount}
};
use mpl_token_metadata::{accounts::Metadata};

declare_id!("389G8ZFHo7sbjsPXYbBfnSsVfPh2GghUUcowmi4S3HDq");

#[program]
pub mod nft_staking {
    use anchor_spl::token::{Transfer, transfer};
    use mpl_token_metadata::accounts::Metadata;

    use super::*;

    pub fn initialize_staking_pool(
        ctx: Context<InitializeStakingPoll>,
        reward_rate: u64,    // Награда в токенах в секунду
        min_stake_time: i64, // Минимальное время стейкинга
    ) -> Result<()> {
        let staking_pool = &mut ctx.accounts.staking_pool;

        staking_pool.authority = ctx.accounts.authority.key();
        staking_pool.reward_token_mint = ctx.accounts.reward_token_mint.key();
        staking_pool.reward_rate = reward_rate;
        staking_pool.min_stake_time = min_stake_time;
        staking_pool.total_staked = 0;
        staking_pool.total_rewards_distributed = 0;
        staking_pool.bump = ctx.bumps.staking_pool;

        emit!(StakingPollInitialized {
            pool: staking_pool.key(),
            authority: staking_pool.authority,
            reward_rate,
        });

        Ok(())
    }

    pub fn stake_nft(ctx: Context<StakeNft>) -> Result<()> {
        let staking_account = &mut ctx.accounts.staking_account;
        let staking_pool = &mut ctx.accounts.staking_pool;

        let data = ctx.accounts.metadata_account.try_borrow_data()?;

        let metadata = Metadata::from_bytes(*data)?;

        verify_collection(metadata)?;

        let clock = Clock::get()?;

        staking_account.staker = ctx.accounts.staker.key();
        staking_account.nft_mint = ctx.accounts.nft_mint.key();
        staking_account.stake_time = clock.unix_timestamp;
        staking_account.last_claim_time = clock.unix_timestamp;
        staking_account.rewards_accumulated = 0;
        staking_account.is_staked = true;
        staking_account.bump = ctx.bumps.staking_account;

        let cpi_context = CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.staker_token_account.to_account_info(),
                to: ctx.accounts.staking_vault.to_account_info(),
                authority: ctx.accounts.staker.to_account_info(),
            }
        );
        transfer(cpi_context, 1)?;

        staking_pool.total_staked += 1;

        emit!(NftStaked {
            staker: staking_account.staker,
            nft_mint: staking_account.nft_mint,
            stake_time: staking_account.stake_time,
            pool: staking_pool.key(),
        });

        Ok(())
    }
}

// Структуры акаунтов

#[derive(Accounts)]
pub struct InitializeStakingPoll<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = StakingPool::LEN,
        seeds = [b"staking_pool", authority.key().as_ref()],
        bump
    )]
    pub staking_pool: Account<'info, StakingPool>,

    pub reward_token_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = authority,
        token::mint = reward_token_mint,
        token::authority = staking_pool,
        seeds = [b"staking_vault", staking_pool.key().as_ref()],
        bump
    )]
    pub staking_vault: Account<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct StakeNft<'info> {
    #[account(mut)]
    pub staker: Signer<'info>,

    pub staking_pool: Account<'info, StakingPool>,

    pub nft_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = staker,
        space = StakingAccount::LEN,
        seeds = [b"staking_account", staker.key().as_ref(), nft_mint.key().as_ref()],
        bump
    )]
    pub staking_account: Account<'info, StakingAccount>,

    /// CHECK: This is a Metaplex metadata PDA validated by constraints
    /// We verify it's the correct PDA using seeds validation
    #[account(
        mut,
        seeds = [b"metadata", token_metadata_program.key().as_ref(), nft_mint.key().as_ref()],
        bump,
    )]
    pub metadata_account: UncheckedAccount<'info>,

    #[account(
        mut,
        constraint = staker_token_account.mint == nft_mint.key(),
        constraint = staker_token_account.owner == staker.key(),
    )]
    pub staker_token_account: Account<'info, TokenAccount>,

    #[account(
        mut,
        token::mint = nft_mint,
        token::authority = staking_pool,
        seeds = [b"staking_vault", nft_mint.key().as_ref()],
        bump
    )]
    pub staking_vault: Account<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    /// CHECK: This is the official Metaplex Token Metadata program
    /// We trust this program ID for metadata operations
    pub token_metadata_program: AccountInfo<'info>
}

// Структуры данных

#[account]
pub struct StakingPool {
    pub authority: Pubkey,              // Владелец пула
    pub reward_token_mint: Pubkey,      // Монета для наград
    pub reward_rate: u64,               // Награда в секунду за 1 NFT
    pub min_stake_time: i64,            // Минимальное время стейкинга
    pub total_staked: u64,              // Всего застейкано NFT
    pub total_rewards_distributed: u64, // Всего распределено наград
    pub bump: u8,                       // PDA bump
}

impl StakingPool {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 8 + 8 + 1;
}

#[account]
pub struct StakingAccount {
    pub staker: Pubkey,              // Владелец NFT
    pub nft_mint: Pubkey,            // Монета NFT
    pub stake_time: i64,             // Время начала стейкинга
    pub last_claim_time: i64,        // Последний клейм наград
    pub rewards_accumulated: u64,    // Всего накоплено наград
    pub is_staked: bool,             // В стейкинге ли сейчас
    pub bump: u8,                    // PDA bump
}

impl StakingAccount {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 8 + 1 + 1;
}

#[error_code]
pub enum StakingError {
    #[msg("Not a verified collection NFT")]
    NotVerifiedCollection,
    #[msg("NFT is not currently staked")]
    NotStaked,
    #[msg("Minimum stake time not reached")]
    MinStakeTimeNotReached,
    #[msg("Calculation overflow")]
    CalculationOverflow,
}

#[error_code]
pub enum MyError {
    #[msg("Invalid Metadata Account")]
    InvalidMetadataAccount,
    #[msg("NFT does not belong to the required collection")]
    NftNotInCollection,
    #[msg("NFT has no collection")]
    NftHasNoCollection,
}

// Evens

#[event]
pub struct StakingPollInitialized {
    pub pool: Pubkey,
    pub authority: Pubkey,
    pub reward_rate: u64,
}

#[event]
pub struct NftStaked {
    pub staker: Pubkey,
    pub nft_mint: Pubkey,
    pub stake_time: i64,
    pub pool: Pubkey,
}

// structs

fn verify_collection<'info>(metadata: Metadata) -> Result<()> {
    require!(
        metadata.collection.as_ref().map(|c| c.verified).unwrap_or(false),
        StakingError::NotVerifiedCollection
    );
    Ok(())
}
