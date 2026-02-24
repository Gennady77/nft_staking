import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { NftStaking } from "../target/types/nft_staking";
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccount, createInitializeMintInstruction, createMint, getMinimumBalanceForRentExemptAccount, getMinimumBalanceForRentExemptMint, MINT_SIZE, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { assert, expect } from "chai";
import { createMetadataAccountV3, createNft, findMetadataPda, MPL_TOKEN_METADATA_PROGRAM_ID, verifyCollection, verifyCollectionV1 } from "@metaplex-foundation/mpl-token-metadata";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { createSignerFromKeypair, generateSigner, keypairIdentity, KeypairSigner, percentAmount, publicKey, signerIdentity, sol } from "@metaplex-foundation/umi";
import { mplTokenMetadata, Metadata } from '@metaplex-foundation/mpl-token-metadata';
import { mplToolbox } from "@metaplex-foundation/mpl-toolbox";
import { bool, option, struct } from "@metaplex-foundation/umi/serializers";
import { SYSTEM_PROGRAM_ID } from "@coral-xyz/anchor/dist/cjs/native/system";
import { createSignerFromKeyPair, createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import { getInitializeMintInstruction, getMintSize, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";

const METADATA_PROGRAM_ID = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

const generateMockNft = async (staker: Keypair, nftMint: Keypair) => {
  const umi = createUmi('http://127.0.0.1:8899')
    .use(mplToolbox())
    .use(mplTokenMetadata());

  console.log('👌 UMI endpoint:', umi.rpc.getEndpoint());

  const stakerUmiKeypair = umi.eddsa.createKeypairFromSecretKey(staker.secretKey);
  const stakerUmiSigner = createSignerFromKeypair(umi, stakerUmiKeypair);
  const nftMintUmiKeypair = umi.eddsa.createKeypairFromSecretKey(nftMint.secretKey);
  const nftMintUmiSigner = createSignerFromKeypair(umi, nftMintUmiKeypair);
  const metadataPDA = findMetadataPda(umi, {
    mint: nftMintUmiKeypair.publicKey,
  });

  console.log('👹 ===== stakerUmiKeypair:', stakerUmiKeypair.publicKey);

  umi.use(keypairIdentity(stakerUmiKeypair));

  let balance = await umi.rpc.getBalance(stakerUmiKeypair.publicKey);

  console.log('🦋 ===== balance:', balance);

  const collectionMint = generateSigner(umi);
  await createNft(umi, {
    mint: collectionMint,
    name: 'Test Collection',
    uri: 'https://example.com/collection.json',
    sellerFeeBasisPoints: percentAmount(5.5),
    isCollection: true,
  }).sendAndConfirm(umi);

  console.log('🦊 ====');

  await createNft(umi, {
    mint: nftMintUmiSigner,
    name: 'Test NFT',
    uri: 'http://example.com/nft.json',
    sellerFeeBasisPoints: percentAmount(5.5),
    collection: {
      key: collectionMint.publicKey,
      verified: false,
    },
  }).sendAndConfirm(umi);

  console.log('😍 ====');

  await verifyCollectionV1(umi, {
    metadata: metadataPDA,
    collectionMint: collectionMint.publicKey,
    authority: stakerUmiSigner,
  });

  console.log('🏐 ====');
};

const generateMockNftWeb3 = async (connection: Connection, staker: Keypair, nftMint: Keypair) => {
  const createAccountInstruction = SystemProgram.createAccount({
    fromPubkey: staker.publicKey,
    newAccountPubkey: nftMint.publicKey,
    space: MINT_SIZE,
    lamports: await getMinimumBalanceForRentExemptMint(connection),
    programId: TOKEN_PROGRAM_ID
  });

  const initializeMintInstruction = createInitializeMintInstruction(
    nftMint.publicKey,
    0,
    staker.publicKey,
    staker.publicKey,
    TOKEN_PROGRAM_ID
  );

  const transaction = new Transaction().add(
    createAccountInstruction,
    initializeMintInstruction,
  );

  const transactionSignature = await sendAndConfirmTransaction(
    connection,
    transaction,
    [staker, nftMint]
  );

  console.log("❤️ Mint Address:", nftMint.publicKey.toBase58());
  console.log("\n👾 Transaction Signature:", transactionSignature);

  const [metadataPDA] = await PublicKey.findProgramAddressSync(
    [Buffer.from('metadata'), METADATA_PROGRAM_ID.toBuffer(), nftMint.publicKey.toBuffer()],
    METADATA_PROGRAM_ID,
  );

  const CreateMetadataAccountDataV3Schema = {
    struct: {
      instruction: "u8",
      data: {},
      isMutable: 'bool',
      option: {
        struct: {
          
        },
      }
    },
  };

  const createMetadataAccountDataV3 = {
    data: {},
    isMutable: false,
  };

  const createMetadaInstruction = new TransactionInstruction({
    keys: [{
      pubkey: metadataPDA,
      isSigner: false,
      isWritable: true,
    }, {
      pubkey: nftMint.publicKey,
      isSigner: false,
      isWritable: false,
    }, {
      pubkey: staker.publicKey,
      isSigner: true,
      isWritable: false,
    }, {
      pubkey: staker.publicKey,
      isSigner: true,
      isWritable: true,
    }, {
      pubkey: staker.publicKey,
      isSigner: false,
      isWritable: false,
    }, {
      pubkey: SYSTEM_PROGRAM_ID,
      isSigner: false,
      isWritable: false,
    }],
    programId: METADATA_PROGRAM_ID,
    data: {},
  });
};

describe("nft_staking", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  // provider.connection.onLogs('all', (logs, context) => {
  //   console.log('🦀 RUST LOGS:', logs.logs);
  // });

  const program = anchor.workspace.nftStaking as Program<NftStaking>;

  let authority: Keypair;
  let staker: Keypair;
  let nftMint: Keypair;

  let rewardTokenMint: PublicKey;

  let stakingPoolPda: PublicKey;
  let stakingAccountPda: PublicKey;
  let stakingVaultPDA: PublicKey;
  let rewardVaultPda: PublicKey;
  let metadataAccountPda: PublicKey;
  let stackerTokenAccount: PublicKey;

  const REWARD_RATE = new anchor.BN(10);
  const MIN_STAKE_TIME = new anchor.BN(60);

  before(async () => {
    authority = Keypair.generate();
    staker = Keypair.generate();
    nftMint = Keypair.generate();

    const connection = provider.connection;

    await connection.confirmTransaction(
      await connection.requestAirdrop(authority.publicKey, 20 * anchor.web3.LAMPORTS_PER_SOL)
    );
    await connection.confirmTransaction(
      await connection.requestAirdrop(staker.publicKey, 20 * anchor.web3.LAMPORTS_PER_SOL)
    );

    rewardTokenMint = await createMint(
      provider.connection,
      authority,
      authority.publicKey,
      null,
      6,
    );
  });

  describe("Initialize Staking Pool", () => {
    it("Should initialize staking pool successfully", async () => {
      [stakingPoolPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("staking_pool"), authority.publicKey.toBuffer()],
        program.programId,
      );

      [rewardVaultPda] = PublicKey.findProgramAddressSync(
        [Buffer.from('reward_vault'), stakingPoolPda.toBuffer()],
        program.programId
      );

      const tx = await program.methods.initializeStakingPool(
        REWARD_RATE,
        MIN_STAKE_TIME,
      )
      .accounts({
        authority: authority.publicKey,
        stakingPool: stakingPoolPda,
        rewardTokenMint,
        rewardVault: rewardVaultPda, 
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([authority])
      .rpc();

      const stakingPool = await program.account.stakingPool.fetch(stakingPoolPda);

      expect(stakingPool.authority.toString()).to.equal(authority.publicKey.toString());
      expect(stakingPool.rewardTokenMint.toString()).to.equal(rewardTokenMint.toString());
      expect(stakingPool.rewardRate.toString()).to.equal(REWARD_RATE.toString());
      expect(stakingPool.minStakeTime.toString()).to.equal(MIN_STAKE_TIME.toString());
      expect(stakingPool.totalStaked.toString()).to.equal('0');
      expect(stakingPool.totalRewardsDistributed.toString()).to.equal('0');
    });

    it("Should fail to initialize staking pool twice", async () => {
      try {
        const tx = await program.methods.initializeStakingPool(
          REWARD_RATE,
          MIN_STAKE_TIME,
        )
        .accounts({
          authority: authority.publicKey,
          stakingPool: stakingPoolPda,
          rewardTokenMint,
          rewardVault: rewardVaultPda, 
          systemProgram: SystemProgram.programId,
          tokenProgram: TOKEN_PROGRAM_ID,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([authority])
        .rpc();

        assert.fail("Should have failed");
      } catch (error) {
        expect(error).to.be.instanceOf(Error);
      }
    });
  });

  describe("Stake NFT", () => {
    before(async () => {
      await generateMockNftWeb3(provider.connection, staker, nftMint);

      stackerTokenAccount = await createAssociatedTokenAccount(
        provider.connection,
        staker,
        nftMint.publicKey,
        staker.publicKey,
      );

      [stakingVaultPDA] = await PublicKey.findProgramAddressSync(
        [Buffer.from('staking_vault'), nftMint.publicKey.toBuffer()],
        program.programId,
      );

      [stakingAccountPda] = await PublicKey.findProgramAddressSync(
        [Buffer.from('staking_account'), staker.publicKey.toBuffer(), nftMint.publicKey.toBuffer()],
        program.programId
      );

      [metadataAccountPda] = await PublicKey.findProgramAddressSync(
        [Buffer.from('metadata'), METADATA_PROGRAM_ID.toBuffer(), nftMint.publicKey.toBuffer()],
        METADATA_PROGRAM_ID,
      );
    });

    it("Should stake NFT successfully", async () => {
      const tx = program.methods.stakeNft()
      .accounts({
        staker: staker.publicKey,
        stakingPool: stakingPoolPda,
        nftMint: nftMint.publicKey,
        stakingAccount: stakingAccountPda,
        metadataAccount: metadataAccountPda,
        stakerTokenAccount: stackerTokenAccount,
        stakingVault: stakingVaultPDA,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        tokenMetadataProgram: MPL_TOKEN_METADATA_PROGRAM_ID,
      })
      .signers([staker])
      .rpc();
    });
  });
});
