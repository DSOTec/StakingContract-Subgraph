import { Staked, Withdrawn, RewardsClaimed, EmergencyWithdrawn, StakingInitialized } from "../generated/StakingContract/StakingContract"
import {
  StakingContract,
  User,
  StakeEvent,
  WithdrawEvent,
  ClaimRewardEvent,
  EmergencyWithdrawEvent,
  DailyStakingStats
} from "../generated/schema"
import { BigInt, Bytes } from "@graphprotocol/graph-ts"

const ZERO = BigInt.fromI32(0)
const ONE = BigInt.fromI32(1)
const STAKING_CONTRACT_ID = "staking-contract"

function getOrCreateStakingContract(): StakingContract {
  let contract = StakingContract.load(STAKING_CONTRACT_ID)
  if (contract == null) {
    contract = new StakingContract(STAKING_CONTRACT_ID)
    contract.stakingToken = Bytes.empty()
    contract.initialApr = ZERO
    contract.minLockDuration = ZERO
    contract.aprReductionPerThousand = ZERO
    contract.emergencyWithdrawPenalty = ZERO
    contract.totalStaked = ZERO
    contract.currentRewardRate = ZERO
    contract.totalUsers = ZERO
    contract.totalStakeEvents = ZERO
    contract.totalWithdrawEvents = ZERO
    contract.totalClaimEvents = ZERO
    contract.totalEmergencyWithdraws = ZERO
    contract.createdAt = ZERO
    contract.updatedAt = ZERO
  }
  return contract
}

function getOrCreateUser(address: Bytes, timestamp: BigInt): User {
  let user = User.load(address.toHex())
  if (user == null) {
    user = new User(address.toHex())
    user.address = address
    user.stakedAmount = ZERO
    user.totalStaked = ZERO
    user.totalWithdrawn = ZERO
    user.totalRewardsClaimed = ZERO
    user.totalEmergencyWithdraws = ZERO
    user.lastStakeTimestamp = ZERO
    user.firstStakeTimestamp = timestamp
    user.createdAt = timestamp
    user.updatedAt = timestamp

    // Update total users count
    let contract = getOrCreateStakingContract()
    contract.totalUsers = contract.totalUsers.plus(ONE)
    contract.save()
  }
  return user
}

function updateDailyStats(
  timestamp: BigInt,
  stakeAmount: BigInt = ZERO,
  withdrawAmount: BigInt = ZERO,
  rewardAmount: BigInt = ZERO,
  isNewUser: boolean = false,
  eventType: string = ""
): void {
  let dayTimestamp = timestamp.div(BigInt.fromI32(86400)).times(BigInt.fromI32(86400))
  let dayId = dayTimestamp.toString()
  
  let dailyStats = DailyStakingStats.load(dayId)
  if (dailyStats == null) {
    dailyStats = new DailyStakingStats(dayId)
    dailyStats.date = new Date(dayTimestamp.toI32() * 1000).toISOString().split('T')[0]
    dailyStats.totalStaked = ZERO
    dailyStats.totalUsers = ZERO
    dailyStats.newStakes = ZERO
    dailyStats.totalWithdrawn = ZERO
    dailyStats.totalRewardsClaimed = ZERO
    dailyStats.averageStakeAmount = ZERO
    dailyStats.stakingEvents = ZERO
    dailyStats.withdrawEvents = ZERO
    dailyStats.claimEvents = ZERO
    dailyStats.emergencyWithdraws = ZERO
  }

  let contract = getOrCreateStakingContract()
  dailyStats.totalStaked = contract.totalStaked
  dailyStats.totalUsers = contract.totalUsers

  if (eventType == "stake") {
    dailyStats.newStakes = dailyStats.newStakes.plus(stakeAmount)
    dailyStats.stakingEvents = dailyStats.stakingEvents.plus(ONE)
  } else if (eventType == "withdraw") {
    dailyStats.totalWithdrawn = dailyStats.totalWithdrawn.plus(withdrawAmount)
    dailyStats.withdrawEvents = dailyStats.withdrawEvents.plus(ONE)
  } else if (eventType == "claim") {
    dailyStats.totalRewardsClaimed = dailyStats.totalRewardsClaimed.plus(rewardAmount)
    dailyStats.claimEvents = dailyStats.claimEvents.plus(ONE)
  } else if (eventType == "emergency") {
    dailyStats.emergencyWithdraws = dailyStats.emergencyWithdraws.plus(ONE)
  }

  if (dailyStats.stakingEvents.gt(ZERO)) {
    dailyStats.averageStakeAmount = dailyStats.newStakes.div(dailyStats.stakingEvents)
  }

  dailyStats.save()
}

export function handleStakingInitialized(event: StakingInitialized): void {
  let contract = getOrCreateStakingContract()
  contract.stakingToken = event.params.stakingToken
  contract.currentRewardRate = event.params.initialRewardRate
  contract.createdAt = event.block.timestamp
  contract.updatedAt = event.block.timestamp
  contract.save()
}

export function handleStaked(event: Staked): void {
  let user = getOrCreateUser(event.params.user, event.block.timestamp)
  let isNewUser = user.totalStaked.equals(ZERO)
  
  // Update user stats
  user.stakedAmount = user.stakedAmount.plus(event.params.amount)
  user.totalStaked = user.totalStaked.plus(event.params.amount)
  user.lastStakeTimestamp = event.params.timestamp
  user.updatedAt = event.block.timestamp
  user.save()

  // Create stake event
  let stakeEvent = new StakeEvent(
    event.transaction.hash.toHex() + "-" + event.logIndex.toString()
  )
  stakeEvent.user = user.id
  stakeEvent.amount = event.params.amount
  stakeEvent.timestamp = event.params.timestamp
  stakeEvent.newTotalStaked = event.params.newTotalStaked
  stakeEvent.currentRewardRate = event.params.currentRewardRate
  stakeEvent.blockNumber = event.block.number
  stakeEvent.transactionHash = event.transaction.hash
  stakeEvent.save()

  // Update contract stats
  let contract = getOrCreateStakingContract()
  contract.totalStaked = event.params.newTotalStaked
  contract.currentRewardRate = event.params.currentRewardRate
  contract.totalStakeEvents = contract.totalStakeEvents.plus(ONE)
  contract.updatedAt = event.block.timestamp
  contract.save()

  // Update daily stats
  updateDailyStats(event.block.timestamp, event.params.amount, ZERO, ZERO, isNewUser, "stake")
}

export function handleWithdrawn(event: Withdrawn): void {
  let user = getOrCreateUser(event.params.user, event.block.timestamp)
  
  // Update user stats
  user.stakedAmount = user.stakedAmount.minus(event.params.amount)
  user.totalWithdrawn = user.totalWithdrawn.plus(event.params.amount)
  user.totalRewardsClaimed = user.totalRewardsClaimed.plus(event.params.rewardsAccrued)
  user.updatedAt = event.block.timestamp
  user.save()

  // Create withdraw event
  let withdrawEvent = new WithdrawEvent(
    event.transaction.hash.toHex() + "-" + event.logIndex.toString()
  )
  withdrawEvent.user = user.id
  withdrawEvent.amount = event.params.amount
  withdrawEvent.timestamp = event.params.timestamp
  withdrawEvent.newTotalStaked = event.params.newTotalStaked
  withdrawEvent.currentRewardRate = event.params.currentRewardRate
  withdrawEvent.rewardsAccrued = event.params.rewardsAccrued
  withdrawEvent.blockNumber = event.block.number
  withdrawEvent.transactionHash = event.transaction.hash
  withdrawEvent.save()

  // Update contract stats
  let contract = getOrCreateStakingContract()
  contract.totalStaked = event.params.newTotalStaked
  contract.currentRewardRate = event.params.currentRewardRate
  contract.totalWithdrawEvents = contract.totalWithdrawEvents.plus(ONE)
  contract.updatedAt = event.block.timestamp
  contract.save()

  // Update daily stats
  updateDailyStats(event.block.timestamp, ZERO, event.params.amount, event.params.rewardsAccrued, false, "withdraw")
}

export function handleRewardsClaimed(event: RewardsClaimed): void {
  let user = getOrCreateUser(event.params.user, event.block.timestamp)
  
  // Update user stats
  user.totalRewardsClaimed = user.totalRewardsClaimed.plus(event.params.amount)
  user.updatedAt = event.block.timestamp
  user.save()

  // Create claim reward event
  let claimEvent = new ClaimRewardEvent(
    event.transaction.hash.toHex() + "-" + event.logIndex.toString()
  )
  claimEvent.user = user.id
  claimEvent.amount = event.params.amount
  claimEvent.timestamp = event.params.timestamp
  claimEvent.newPendingRewards = event.params.newPendingRewards
  claimEvent.totalStaked = event.params.totalStaked
  claimEvent.blockNumber = event.block.number
  claimEvent.transactionHash = event.transaction.hash
  claimEvent.save()

  // Update contract stats
  let contract = getOrCreateStakingContract()
  contract.totalClaimEvents = contract.totalClaimEvents.plus(ONE)
  contract.updatedAt = event.block.timestamp
  contract.save()

  // Update daily stats
  updateDailyStats(event.block.timestamp, ZERO, ZERO, event.params.amount, false, "claim")
}

export function handleEmergencyWithdrawn(event: EmergencyWithdrawn): void {
  let user = getOrCreateUser(event.params.user, event.block.timestamp)
  
  // Update user stats
  user.stakedAmount = user.stakedAmount.minus(event.params.amount)
  user.totalEmergencyWithdraws = user.totalEmergencyWithdraws.plus(ONE)
  user.updatedAt = event.block.timestamp
  user.save()

  // Create emergency withdraw event
  let emergencyEvent = new EmergencyWithdrawEvent(
    event.transaction.hash.toHex() + "-" + event.logIndex.toString()
  )
  emergencyEvent.user = user.id
  emergencyEvent.amount = event.params.amount
  emergencyEvent.penalty = event.params.penalty
  emergencyEvent.timestamp = event.params.timestamp
  emergencyEvent.newTotalStaked = event.params.newTotalStaked
  emergencyEvent.blockNumber = event.block.number
  emergencyEvent.transactionHash = event.transaction.hash
  emergencyEvent.save()

  // Update contract stats
  let contract = getOrCreateStakingContract()
  contract.totalStaked = event.params.newTotalStaked
  contract.totalEmergencyWithdraws = contract.totalEmergencyWithdraws.plus(ONE)
  contract.updatedAt = event.block.timestamp
  contract.save()

  // Update daily stats
  updateDailyStats(event.block.timestamp, ZERO, ZERO, ZERO, false, "emergency")
}