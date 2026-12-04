// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
import {AgentVault} from "../AgentVault.sol";
interface Vm {
    function prank(address) external;
    function deal(address,uint256) external;
    function expectRevert(bytes4) external;
    function warp(uint256) external;
}

contract AgentVaultTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant OPERATOR = address(42);
    address payable private constant RECIPIENT = payable(address(77));
    AgentVault private vault;

    function setUp() external {
        vault = new AgentVault(address(this));
        vault.setPolicy(OPERATOR, 5 ether, 3 ether);
        vault.setRecipient(RECIPIENT, true);
        vm.deal(address(vault), 10 ether);
    }

    function testEnforcesAuthorizationAndRecipient() external {
        vm.expectRevert(AgentVault.Unauthorized.selector);
        vault.pay(bytes32(uint256(1)), RECIPIENT, 1 ether);
        vm.expectRevert(AgentVault.InvalidPayment.selector);
        vm.prank(OPERATOR);
        vault.pay(bytes32(uint256(1)), payable(address(89)), 1 ether);
    }

    function testEnforcesLimitsAndReplay() external {
        bytes32 first = bytes32(uint256(1));
        bytes32 second = bytes32(uint256(2));
        vm.expectRevert(AgentVault.InvalidPayment.selector);
        vm.prank(OPERATOR);
        vault.pay(first, RECIPIENT, 4 ether);
        vm.prank(OPERATOR);
        vault.pay(first, RECIPIENT, 3 ether);
        vm.expectRevert(AgentVault.InvalidPayment.selector);
        vm.prank(OPERATOR);
        vault.pay(first, RECIPIENT, 1 ether);
        vm.expectRevert(AgentVault.InvalidPayment.selector);
        vm.prank(OPERATOR);
        vault.pay(second, RECIPIENT, 3 ether);
        vm.warp(block.timestamp + 1 days);
        vm.prank(OPERATOR);
        vault.pay(second, RECIPIENT, 3 ether);
        require(RECIPIENT.balance == 6 ether);
    }
}
